const { createClient } = require('@supabase/supabase-js');
const SteamUser = require('steam-user');
const express = require('express');
const { ImapFlow } = require('imapflow');
const { Telegraf } = require('telegraf');

// --- НАСТРОЙКИ ---
const SUPABASE_URL = 'https://supabase.co';
const SUPABASE_KEY = 'sb_secret_iSlpEQLLhhtEXBrE5VHeqQ_ToMNzAQt';
const BOT_TOKEN = '8176115672:AAHEK1ZxNfvuGVgJ57TVoVyIN3ZH41rjWrI';
const ADMIN_ID = 5711285774;

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const bot = new Telegraf(BOT_TOKEN);

// МАКСИМАЛЬНЫЙ СПИСОК (32 игры)
const gamesToPlay = [
    730, 570, 1172470, 236390, 721390, 444090, 578080, 238960, 304930, 8500, 
    440, 386180, 1085660, 230410, 1374840, 1145360, 1638610, 2357570, 496790, 
    1732930, 1793340, 1179620, 1049800, 2371300, 2630550, 1710640, 2331880, 
    1203220, 2174630, 2067410, 1240440, 1326410
];

let sessions = {};
const app = express();
app.use(express.urlencoded({ extended: true }));

// --- ФУНКЦИЯ НАКРУТКИ + АВТОДОБАВЛЕНИЕ ---
async function startBoosting(acc) {
    if (sessions[acc.steam_login]) return;
    const client = new SteamUser();

    client.logOn({ accountName: acc.steam_login, password: acc.steam_password });

    client.on('loggedOn', async () => {
        console.log(`[${acc.steam_login}] В сети. Активирую игры...`);
        try {
            // Вот эта команда ДОБАВЛЯЕТ игры в библиотеку автоматически
            await client.requestFreeLicense(gamesToPlay);
        } catch (e) {
            console.log(`[${acc.steam_login}] Лицензии: ${e.message}`);
        }
        client.setPersona(SteamUser.EPersonaState.Online);
        client.gamesPlayed(gamesToPlay);
        sessions[acc.steam_login] = client;
    });

    client.on('error', (err) => {
        console.log(`[${acc.steam_login}] Ошибка: ${err.message}`);
        delete sessions[acc.steam_login];
    });
}

// --- ПОИСК КОДА ---
async function getSteamCode(email, emailPassword) {
    const client = new ImapFlow({
        host: '://beget.com',
        port: 993,
        secure: true,
        auth: { user: email, pass: emailPassword }
    });
    await client.connect();
    let lock = await client.getMailboxLock('INBOX');
    let code = null;
    try {
        let messages = await client.listMessages({}, {recent: true});
        for (let i = messages.length - 1; i >= 0; i--) {
            let { content } = await client.download(messages[i].uid);
            let body = content.toString();
            let match = body.match(/\b([A-Z0-9]{5})\b/);
            if (match) { code = match[0]; break; }
        }
    } finally { lock.release(); await client.logout(); }
    return code;
}

// --- САЙТ ---
app.get('/', (req, res) => {
    res.send(`
        <body style="font-family:sans-serif; text-align:center; background:#f4f7f9; padding-top:100px;">
            <div style="display:inline-block; background:white; padding:30px; border-radius:10px; box-shadow:0 2px 10px rgba(0,0,0,0.1);">
                <h2>🔑 murdegun.ru Access</h2>
                <form action="/view" method="POST">
                    <input name="email" placeholder="Email" required style="padding:10px; width:250px; margin-bottom:10px;"><br>
                    <input name="password" type="password" placeholder="Password" required style="padding:10px; width:250px; margin-bottom:10px;"><br>
                    <button type="submit" style="padding:10px 20px; background:#007bff; color:white; border:none; border-radius:5px; cursor:pointer;">Get Steam Code</button>
                </form>
            </div>
        </body>
    `);
});

app.post('/view', async (req, res) => {
    const { email, password } = req.body;
    const { data: acc } = await supabase.from('accounts').select('*').eq('email', email).eq('email_password', password).single();
    if (!acc) return res.send('❌ Invalid email or password.');

    const code = await getSteamCode(acc.email, acc.email_password);
    res.send(`<div style="text-align:center; font-family:sans-serif; margin-top:100px;"><h1>Code: ${code || 'Not found yet'}</h1><br><a href="/">Back</a></div>`);
});

// --- КОМАНДЫ БОТА ---
bot.on('text', async (ctx) => {
    if (ctx.from.id !== ADMIN_ID) return;
    const text = ctx.message.text;

    // Добавить: почта:пароль_почты:логин_стим:пароль_стим
    const parts = text.split(':');
    if (parts.length === 4) {
        const [email, emailPass, sLogin, sPass] = parts;
        await supabase.from('accounts').insert([{ email, email_password: emailPass, steam_login: sLogin, steam_password: sPass }]);
        startBoosting({ steam_login: sLogin, steam_password: sPass });
        return ctx.reply('✅ Аккаунт добавлен и запущен!');
    }

    if (text === '/list') {
        const { data } = await supabase.from('accounts').select('steam_login');
        let msg = '📋 В базе:\n' + data.map(a => `• ${a.steam_login}`).join('\n');
        return ctx.reply(msg);
    }

    if (text.startsWith('/del ')) {
        const login = text.split(' ')[1];
        await supabase.from('accounts').delete().eq('steam_login', login);
        if (sessions[login]) { sessions[login].logOff(); delete sessions[login]; }
        return ctx.reply(`🗑 ${login} удален.`);
    }
});

async function init() {
    const { data } = await supabase.from('accounts').select('*').eq('is_boosting', true);
    if (data) data.forEach(acc => startBoosting(acc));
}

init();
bot.launch();
app.listen(process.env.PORT || 3000);
