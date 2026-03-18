import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../server.js';

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || 'secret';

router.post('/login', async (req, res) => {
  const { email, senha } = req.body;
  try {
    const { rows } = await pool.query(
      'SELECT * FROM usuarios WHERE email=$1 AND ativo=true', [email]
    );
    if (!rows.length) return res.status(401).json({ erro: 'Email ou senha incorretos' });

    const usuario = rows[0];

    // Compatibilidade com senha em texto puro (admin inicial)
    let senhaOk = false;
    if (usuario.senha_hash.startsWith('$2')) {
      senhaOk = await bcrypt.compare(senha, usuario.senha_hash);
    } else {
      senhaOk = senha === (process.env.ADMIN_PASSWORD || 'Admin@2024');
    }

    // Fallback para variável de ambiente
    if (!senhaOk && email === process.env.ADMIN_EMAIL) {
      senhaOk = senha === process.env.ADMIN_PASSWORD;
    }

    if (!senhaOk) return res.status(401).json({ erro: 'Email ou senha incorretos' });

    await pool.query('UPDATE usuarios SET ultimo_acesso=NOW() WHERE id=$1', [usuario.id]);

    const token = jwt.sign(
      { id: usuario.id, email: usuario.email, nome: usuario.nome, perfil: usuario.perfil },
      JWT_SECRET, { expiresIn: '8h' }
    );
    res.json({ token, nome: usuario.nome, email: usuario.email, perfil: usuario.perfil });
  } catch (e) {
    // Fallback se tabela usuarios não existe ainda
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@ultracenter.com';
    const adminPass  = process.env.ADMIN_PASSWORD || 'Admin@2024';
    if (email === adminEmail && senha === adminPass) {
      const token = jwt.sign(
        { id: 'admin', email: adminEmail, nome: 'Administrador', perfil: 'admin' },
        JWT_SECRET, { expiresIn: '8h' }
      );
      return res.json({ token, nome: 'Administrador', email: adminEmail, perfil: 'admin' });
    }
    res.status(401).json({ erro: 'Email ou senha incorretos' });
  }
});

router.get('/me', (req, res) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '');
    const user = jwt.verify(token, JWT_SECRET);
    res.json(user);
  } catch {
    res.status(401).json({ erro: 'Token inválido' });
  }
});

export default router;
