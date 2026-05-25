import { Request, Response } from "express";
import db from "../database";
import jwt from "jsonwebtoken";
import { RetornoPayload } from "../Tipos/retornoPayload";
import ValidarToken from "../Services/jwtServices";

function usuarioEhAdmin(payload: RetornoPayload | null): boolean {
    return Number(payload?.tipo) === 1;
}

export const usuarioLogado = async (req: Request, res: Response) => {
    // COOKIE + JWT:
    // O token vem do cookie e não do localStorage ou do header Authorization.
    const token = req.cookies.token;
    const payload = ValidarToken(token as string) as RetornoPayload | null;

    if (payload) {
        res.json({ success: true, user: payload });
    } else {
        res.status(401).json({ success: false, message: "Token inválido" });
    }
};

export const login = async (req: Request, res: Response) => {
    const { email, password } = req.body;
    const query = `SELECT * FROM usuario WHERE email = $1 AND senha = $2`;

    const result = await db.query(query, [email, password]);

    if (result.rowCount && result.rowCount > 0) {
        // JWT:
        // Depois do login correto, o backend cria um token com dados básicos do usuário.
        const token = jwt.sign(
            {
                id: result.rows[0].id,
                email: result.rows[0].email,
                tipo: result.rows[0].tipo_usuario_id,
                nome: result.rows[0].nome
            },
            (global as any).segredoJwt
        );

        // COOKIE / CSRF:
        // httpOnly impede acesso via JavaScript.
        // sameSite strict ajuda a evitar CSRF.
        res.cookie("token", token, {
            httpOnly: true,
            sameSite: "strict",
            secure: false
        });

        res.json({ success: true });
    } else {
        res.status(401).json({ success: false, message: "Falha no login" });
    }
};

export const novoLogin = async (req: Request, res: Response) => {
    const { email, password, nome } = req.body;

    if (!validarSenha(password)) {
        return res.status(400).json({
            success: false,
            message: "A senha deve conter pelo menos 8 caracteres, incluindo letras maiúsculas, minúsculas, números e caracteres especiais."
        });
    }

    const nomeNormalizado = normalizarNome(nome);
    const queryNomeIpuExiste = `SELECT * FROM iptu WHERE nome = $1`;
    const iptuResult = await db.query(queryNomeIpuExiste, [nomeNormalizado]);

    if (iptuResult.rowCount && iptuResult.rowCount > 0) {
        const query = `INSERT INTO usuario (email, senha, nome, tipo_usuario_id) VALUES ($1, $2, $3, 3) RETURNING id, email, nome, tipo_usuario_id`;
        const result = await db.query(query, [email, password, nome]);

        const queryUpdateTabelaIptu = `UPDATE iptu SET usuario_id = $1 WHERE nome = $2`;
        const resultUpdate = await db.query(queryUpdateTabelaIptu, [result.rows[0].id, nomeNormalizado]);

        if (result.rowCount && result.rowCount > 0 && resultUpdate.rowCount && resultUpdate.rowCount > 0) {
            const token = jwt.sign(
                {
                    id: result.rows[0].id,
                    email: result.rows[0].email,
                    tipo: result.rows[0].tipo_usuario_id,
                    nome: result.rows[0].nome
                },
                (global as any).segredoJwt
            );

            res.cookie("token", token, {
                httpOnly: true,
                sameSite: "strict",
                secure: false
            });

            res.json({ success: true, user: result.rows[0] });
        } else {
            res.status(401).json({ success: false, message: "Falha no cadastro" });
        }
    } else {
        res.status(404).json({ success: false, message: `Nome '${nome}' não encontrado no cadastro de munícipes` });
    }
};

export const atualizarIptu = async (req: Request, res: Response) => {
    const { usuarioId, novoValor } = req.body;

    // CORREÇÃO COMPLEMENTAR:
    // Antes o código buscava req.headers.authorization.
    // Agora busca o JWT no cookie, igual ao Dashboard.
    const token = req.cookies.token;
    const payload = ValidarToken(token as string) as RetornoPayload | null;

    if (!payload) {
        return res.status(401).json({ success: false, message: "Token inválido" });
    }

    // BROKEN ACCESS CONTROL:
    // A atualização de IPTU é função administrativa.
    if (!usuarioEhAdmin(payload)) {
        return res.status(403).json({ success: false, message: "Apenas administradores podem atualizar IPTUs." });
    }

    const query = `UPDATE iptu SET valor = $1 WHERE usuario_id = $2`;

    try {
        await db.query(query, [novoValor, usuarioId]);
        res.json({ message: "IPTU atualizado" });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
};

export const getIptuPorIdUsuario = async (req: Request, res: Response) => {
    const token = req.cookies.token;
    const payload = ValidarToken(token as string) as RetornoPayload | null;

    if (!payload) {
        return res.status(401).json({ success: false, message: "Token inválido" });
    }

    const query = `SELECT * FROM iptu WHERE usuario_id = $1`;

    try {
        const result = await db.query(query, [payload.id]);
        res.json({ iptu: result.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
};

export const getIptus = async (req: Request, res: Response) => {
    // CORREÇÃO COMPLEMENTAR:
    // A listagem geral de IPTUs também usa o JWT do cookie.
    const token = req.cookies.token;
    const payload = ValidarToken(token as string) as RetornoPayload | null;

    if (!payload) {
        return res.status(401).json({ success: false, message: "Token inválido" });
    }

    // BROKEN ACCESS CONTROL:
    // Só o usuário tipo 1, Admin, pode listar todos os IPTUs.
    if (!usuarioEhAdmin(payload)) {
        return res.status(403).json({ success: false, message: "Apenas administradores podem acessar esse recurso." });
    }

    const query = `SELECT * FROM iptu`;

    try {
        const result = await db.query(query);
        res.json({ iptu: result.rows });
    } catch (err: any) {
        res.status(500).json({ error: err.message });
    }
};

export const getQRCodeOrCodBarras = async (req: Request, res: Response) => {
    const tipo = req.query.tipo as string;
    const token = req.cookies.token;
    const payload = ValidarToken(token as string) as RetornoPayload | null;

    if (!payload) {
        return res.status(401).json({ success: false, message: "Token inválido" });
    }

    let codigoHtml = "";

    if (tipo !== "codigoDeBarras" && tipo !== "qrcode") {
        return res.status(400).json({ error: "Tipo inválido" });
    }

    if (tipo === "codigoDeBarras") {
        codigoHtml = `<img src="https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=123456789" />`;
    } else if (tipo === "qrcode") {
        codigoHtml = `<img src="https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=QRCodeDemo" />`;
    }

    const xss = require("xss");
    const textoLimpo = xss(tipo);

    res.send(`<h2>Tipo selecionado: ${textoLimpo}</h2>${codigoHtml}`);
};

export function normalizarNome(nome: string): string {
    return nome
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toUpperCase()
        .trim();
}

export function validarSenha(senha: string): boolean {
    const regex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{8,}$/;
    return regex.test(senha);
}
