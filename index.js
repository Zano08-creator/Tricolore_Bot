"use strict";

const {
    Client,
    GatewayIntentBits,
    EmbedBuilder,
    REST,
    Routes,
    SlashCommandBuilder,
} = require("discord.js");
const { Shoukaku, Connectors, Constants } = require("shoukaku");
const Parser  = require("rss-parser");
const express = require("express");
// Node 18+ ha fetch nativo (Shoukaku v4 richiede già node >=18).
// Rimosso "node-fetch": la v3 è ESM-only e rompe require(), e non
// supporta più l'opzione "timeout" che veniva passata sotto.

// ─────────────────────────────────────────────
//  CONFIGURAZIONE
// ─────────────────────────────────────────────
const TOKEN     = process.env.TOKEN;
const CLIENT_ID = process.env.CLIENT_ID || "1512928969849311272";
const PORT      = process.env.PORT      || 3000;

if (!TOKEN) { console.error("[FATAL] TOKEN mancante."); process.exit(1); }

// ─────────────────────────────────────────────
//  LAVALINK NODES
// ─────────────────────────────────────────────
// NOTA IMPORTANTE: i nodi pubblici sotto sono server community gratuiti,
// non gestiti da noi. Il loro uptime e la loro versione Lavalink possono
// cambiare senza preavviso, ed è la causa più comune di errori
// "502 / websocket closed": non è un problema del bot, ma del server remoto
// che è temporaneamente giù, sovraccarico, o (raramente) è tornato ad una
// versione incompatibile col protocollo v4 di Shoukaku. Se un nodo resta
// spesso non disponibile conviene: 1) verificarne manualmente la versione con
// `curl https://<host>/version` (deve rispondere 4.x.x), oppure 2) sostituirlo
// con altri nodi da liste community aggiornate, oppure 3) affidarsi solo al
// nodo self-hosted (LAVALINK_HOST), che è sotto il tuo controllo ed è
// l'opzione più affidabile in assoluto.
//
// STORICO:
// - 27/07/2026: rimosso "trinium-ssl" (offline), aggiunto "jirayu".
// - 29/07/2026: corretto "jirayu" (porta 13592, secure:false, password
//   "youshallnotpass"): il TLS su quella porta causava i loop di errore.
// - 01/10/2026: sostituiti i vecchi nodi serenetia / millohost / ajieblogs
//   con i nodi "Nazha Free Lavalink" (Lavalink v4.2.2, SSL, porta 443):
//   https://github.com/knownasrazi/nazha-free-lavalink
// - 01/10/2026 (sera): rimossi "nazha-sg3" (DNS ENOTFOUND) e "jirayu"
//   (HTTP 404 sul websocket). Watchdog corretto: non rimuove più i nodi in
//   CONNECTING/RECONNECTING (li gestisce già Shoukaku).
// - 21/10/2026: aggiunti i 4 nodi HeavenCloud (EU / India / US / SG, v4, SSL,
//   porta 443, password "heavencloud"):
//   https://github.com/Manaseditz10/lavalink-hosting
//   Mantenuti nazha-us / nazha-sg1 / nazha-sg2 (health check 21/09/2026).
//   Corretto il campo "url": in Shoukaku v4 deve essere "host:porta" (il campo
//   separato "port" viene ignorato).
// - 01/11/2026: ampliata la lista di fallback a 11 nodi pubblici: riaggiunti
//   "nazha-sg3" (ancora elencato come attivo nella lista DarrenOfficial,
//   PR #824) e i due nodi AjieDev v4 ("ajie-v4" e "serenetia-v4", in coda
//   perché sono server di sviluppo con uptime incostante). I nodi che non
//   rispondono vengono semplicemente ignorati: Shoukaku/watchdog continuano
//   a ritentare in background senza bloccare il bot.
// - 02/11/2026: aggiunti due nodi v4 presi dalla lista community
//   stackryze/lavalink-list: "rive" (lavalink.rive.wtf:443, SSL) e
//   "stackryze" (188.245.207.225:2333, SENZA SSL). Non è stato possibile
//   testarli live da qui: se uno non si connette, il watchdog lo ritenta
//   in background senza bloccare il bot, e puoi controllare lo stato reale
//   di ogni nodo su /health.
// - 14/12/2026: lista ampliata a 17 nodi pubblici. Novità: "heaven-in-nossl"
//   (porta 2333 senza SSL), "trinium-ssl" / "trinium-nossl" (TriniumHost,
//   v4.2.2, password "free"), "millohost" e "serenetia-v4-80" (porta 80
//   senza SSL). Non testati live: verifica lo stato reale su /health.
//   NB: la password di Serenetia compare in due varianti nelle liste
//   ("https://dsc.gg/ajidevserver" oppure "https://seretia.link/discord"):
//   se non si autentica, prova l'altra.
//
// L'ordine qui sotto è anche l'ordine di preferenza: ensurePlayer() e
// getAvailableNode() scelgono il PRIMO nodo connesso trovato, quindi il
// self-hosted (se configurato) viene sempre provato per primo.
function buildNodeList() {
    const nodes = [];
    if (process.env.LAVALINK_HOST) {
        const host = process.env.LAVALINK_HOST;
        const port = parseInt(process.env.LAVALINK_PORT || "443", 10);
        nodes.push({
            name:   "self-hosted",
            url:    `${host}:${port}`,
            auth:   process.env.LAVALINK_PASS || "youshallnotpass",
            secure: (process.env.LAVALINK_SSL ?? "true") !== "false",
        });
        console.log(`[CONFIG] Nodo self-hosted (priorità 1): ${host}:${port}`);
    } else {
        console.warn(
            "[CONFIG] Nessun LAVALINK_HOST impostato: il bot dipenderà SOLO da nodi " +
            "pubblici di terzi, che possono essere instabili o andare offline senza preavviso."
        );
    }

    // Nodi pubblici di fallback (Lavalink v4), in ordine di preferenza.
    // Se uno smette di funzionare stabilmente, rimuovilo da qui
    // o sostituiscilo (vedi nota sopra).
    nodes.push(
        // ── HeavenCloud (Europa per primo: latenza minore dall'Italia) ──
        { name: "heaven-eu",       url: "eu.lavalink.heavencloud.in:443", auth: "heavencloud", secure: true  },
        { name: "heaven-in",       url: "lavalink.heavencloud.in:443",    auth: "heavencloud", secure: true  },
        { name: "heaven-in-nossl", url: "lavalink.heavencloud.in:2333",   auth: "heavencloud", secure: false },
        { name: "heaven-us",       url: "us.lavalink.heavencloud.in:443", auth: "heavencloud", secure: true  },
        { name: "heaven-sg",       url: "sg.lavalink.heavencloud.in:443", auth: "heavencloud", secure: true  },

        // ── Nazha (v4.2.2, SSL) ──
        { name: "nazha-us",  url: "lavalink.nazha.online:443", auth: "nazhafreelava",                 secure: true },
        { name: "nazha-sg1", url: "sg-1.nazha.online:443",     auth: "https://discord.gg/XeSCnk57ZF", secure: true },
        { name: "nazha-sg2", url: "sg-2.nazha.online:443",     auth: "https://discord.gg/XeSCnk57ZF", secure: true },
        { name: "nazha-sg3", url: "sg-3.nazha.online:443",     auth: "https://discord.gg/XeSCnk57ZF", secure: true },

        // ── TriniumHost (v4.2.2, password "free") ──
        { name: "trinium-ssl",   url: "lavalink-v4.triniumhost.com:443", auth: "free", secure: true  },
        { name: "trinium-nossl", url: "lavalink.triniumhost.com:4333",   auth: "free", secure: false },

        // ── Lista community stackryze ──
        { name: "rive",      url: "lavalink.rive.wtf:443", auth: "youshallnotpass", secure: true  },
        { name: "stackryze", url: "188.245.207.225:2333",  auth: "youshallnotpass", secure: false },

        // ── Millohost (v4.2.1) ──
        { name: "millohost", url: "lava-v4.millohost.my.id:443", auth: "https://discord.gg/mjS5J2K3ep", secure: true },

        // ── AjieDev / Serenetia (server di sviluppo: uptime incostante, quindi in coda) ──
        { name: "serenetia-v4",    url: "lavalinkv4.serenetia.com:443", auth: "https://dsc.gg/ajidevserver", secure: true  },
        { name: "serenetia-v4-80", url: "lavalinkv4.serenetia.com:80",  auth: "https://dsc.gg/ajidevserver", secure: false },
        { name: "ajie-v4",         url: "lava-v4.ajieblogs.eu.org:443", auth: "https://dsc.gg/ajidevserver", secure: true  },
    );
    return nodes;
}

const LAVALINK_NODES = buildNodeList();

// ─────────────────────────────────────────────
//  FEED RSS ANSA
// ─────────────────────────────────────────────
const FEEDS = [
    { url: "https://www.ansa.it/sito/notizie/politica/politica_rss.xml", label: "Politica", color: 0x2b5ce6 },
    { url: "https://www.ansa.it/sito/notizie/economia/economia_rss.xml", label: "Economia", color: 0x27ae60 },
    { url: "https://www.ansa.it/sito/notizie/mondo/mondo_rss.xml",       label: "Mondo",    color: 0xe67e22 },
    { url: "https://www.ansa.it/sito/notizie/cronaca/cronaca_rss.xml",   label: "Cronaca",  color: 0xe74c3c },
];
const rssParser = new Parser({ timeout: 10_000 });

// ─────────────────────────────────────────────
//  STATO MUSICALE
// ─────────────────────────────────────────────
const musicStates = new Map();

function getMusicState(guildId) {
    if (!musicStates.has(guildId)) {
        musicStates.set(guildId, {
            queue:       [],
            player:      null,
            current:     null,
            volume:      100,
            loop:        "none",
            shuffle:     false,
            textChannel: null,
            isPlaying:   false,
        });
    }
    return musicStates.get(guildId);
}

function formatDuration(ms) {
    if (!ms || ms <= 0) return "🔴 Live";
    const s   = Math.floor(ms / 1000);
    const h   = Math.floor(s / 3600);
    const m   = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2,"0")}:${String(sec).padStart(2,"0")}`;
    return `${m}:${String(sec).padStart(2,"0")}`;
}

// ─────────────────────────────────────────────
//  PLAYER
// ─────────────────────────────────────────────
async function playNext(guildId) {
    const state = getMusicState(guildId);
    const { queue, loop, shuffle, player } = state;

    if (!player || player.destroyed) { state.isPlaying = false; return; }

    if (queue.length === 0 && loop !== "track") {
        state.current   = null;
        state.isPlaying = false;
        state.textChannel?.send("✅ **Coda terminata.** Aggiungi canzoni con `/play`!").catch(() => {});
        return;
    }

    let track;
    if (loop === "track" && state.current) {
        track = state.current;
    } else {
        const idx = shuffle && queue.length > 1 ? Math.floor(Math.random() * queue.length) : 0;
        track = queue.splice(idx, 1)[0];
        if (loop === "queue") queue.push({ ...track });
    }

    state.current   = track;
    state.isPlaying = true;

    try {
        await player.playTrack({ track: { encoded: track.encoded } });
        await player.setGlobalVolume(state.volume);

        const lyricsUrl = await findLyricsLink(track.title);

        const embed = new EmbedBuilder()
            .setColor(0x1db954)
            .setAuthor({ name: "▶  Ora in riproduzione" })
            .setTitle(track.title.slice(0, 256))
            .setURL(track.uri)
            .setThumbnail(track.thumbnail ?? null)
            .addFields(
                { name: "⏱ Durata",       value: formatDuration(track.duration), inline: true },
                { name: "👤 Richiesto da", value: track.requestedBy,              inline: true },
                { name: "🔊 Volume",       value: `${state.volume}%`,             inline: true },
                { name: "🔁 Loop",         value: state.loop,                     inline: true },
                { name: "🔀 Shuffle",      value: state.shuffle ? "✅" : "❌",    inline: true },
                { name: "📋 In coda",      value: `${queue.length} brani`,        inline: true },
                { name: "📝 Testo ->",     value: lyricsUrl ? `[Clicca qui](${lyricsUrl})` : "La seguente canzone non ha un testo", inline: false },
            )
            .setFooter({ text: "Tricolore Music" })
            .setTimestamp();
        state.textChannel?.send({ embeds: [embed] }).catch(() => {});
    } catch (err) {
        console.error("[MUSIC] Errore playTrack:", err.message);
        state.isPlaying = false;
        playNext(guildId);
    }
}


// ─────────────────────────────────────────────
//  AI: Groq
// ─────────────────────────────────────────────
const GROQ_KEY = process.env.GROQ_KEY;

const SYSTEM_PROMPT =
    "Sei Tricolore, un assistente simpatico in un server Discord italiano. " +
    "Rispondi SEMPRE in italiano, in modo chiaro e conciso (massimo 2-3 frasi). " +
    "Non usare markdown, asterischi o simboli speciali.";

async function askAI(domanda) {
    if (!GROQ_KEY) { console.error("[AI] GROQ_KEY non impostata!"); return null; }

    // fetch nativo non ha più l'opzione "timeout": la implementiamo con AbortController.
    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 15_000);

    try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST",
            headers: {
                "Content-Type":  "application/json",
                "Authorization": `Bearer ${GROQ_KEY}`,
            },
            body: JSON.stringify({
                // FIX (01/09/2026): "llama-3.1-8b-instant" è stato deprecato
                // e rimosso da Groq (annuncio 17/06/2026) -> causava HTTP 404
                // "[AI] Groq fallito: Groq HTTP 404" (non era un problema di
                // API key). Sostituito con il modello consigliato da Groq
                // come alternativa: https://console.groq.com/docs/deprecations
                model:       "openai/gpt-oss-20b",
                messages:    [
                    { role: "system", content: SYSTEM_PROMPT },
                    { role: "user",   content: domanda },
                ],
                max_tokens:  200,
                temperature: 0.7,
            }),
            signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
        const data     = await res.json();
        const risposta = data?.choices?.[0]?.message?.content?.trim();
        if (!risposta) throw new Error("Risposta vuota");
        return risposta;
    } catch (err) {
        const msg = err.name === "AbortError" ? "Timeout richiesta Groq" : err.message;
        console.error("[AI] Groq fallito:", msg);
        return null;
    } finally {
        clearTimeout(timeoutId);
    }
}

// ─────────────────────────────────────────────
//  GENIUS: link al testo (NON il testo stesso)
// ─────────────────────────────────────────────
// NOTA: qui recuperiamo SOLO il link alla pagina del testo su Genius, mai
// il testo vero e proprio (che è materiale protetto da copyright e non va
// riprodotto in chat). Se GENIUS_TOKEN non è configurato, la funzione
// ritorna sempre null e il bot mostrerà semplicemente "testo non disponibile".
const GENIUS_TOKEN = process.env.GENIUS_TOKEN;
const lyricsLinkCache  = new Map(); // "titolo pulito" -> { url, at }
const LYRICS_CACHE_TTL = 60 * 60 * 1000; // 1 ora

async function findLyricsLink(title) {
    if (!GENIUS_TOKEN) return null;
    if (!title) return null;

    // Ripulisce un po' il titolo (rimuove roba tipo "(Official Video)",
    // "[Lyrics]", "Official Audio", ecc.) per migliorare i risultati di ricerca.
    const cleanTitle = title
        .replace(/\(.*?\)|\[.*?\]/g, "")
        .replace(/official\s*(video|audio|music video|lyrics?)/gi, "")
        .trim();

    if (!cleanTitle) return null;

    const cacheKey = cleanTitle.toLowerCase();
    const cached   = lyricsLinkCache.get(cacheKey);
    if (cached && (Date.now() - cached.at) < LYRICS_CACHE_TTL) return cached.url;

    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 8_000);
    try {
        const res = await fetch(
            `https://api.genius.com/search?q=${encodeURIComponent(cleanTitle)}`,
            {
                headers: { "Authorization": `Bearer ${GENIUS_TOKEN}` },
                signal:  controller.signal,
            }
        );
        if (!res.ok) throw new Error(`Genius HTTP ${res.status}`);
        const data = await res.json();
        const hit  = data?.response?.hits?.[0]?.result;
        const url  = hit?.url ?? null;

        lyricsLinkCache.set(cacheKey, { url, at: Date.now() });
        return url;
    } catch (err) {
        const msg = err.name === "AbortError" ? "Timeout richiesta Genius" : err.message;
        console.error("[LYRICS] Errore ricerca Genius:", msg);
        return null;
    } finally {
        clearTimeout(timeoutId);
    }
}

// ─────────────────────────────────────────────
//  IMMAGINE FISSA PER /femboy
// ─────────────────────────────────────────────
// Metti qui il link della tua immagine: verrà mostrata SEMPRE,
// identica, ogni volta che qualcuno usa /femboy.
const FEMBOY_GIF = "https://i.imgur.com/DOGOUIz.gif";

// ─────────────────────────────────────────────
//  GIF PER /tsundere (scelta a caso tra più link)
// ─────────────────────────────────────────────
const TSUNDERE_GIFS = [
    "https://i.imgur.com/LvqCv7O.gif",
    "https://i.imgur.com/yovTEyD.gif",
    "https://i.imgur.com/fOTLqoq.gif",
];

function getRandomTsundereGif() {
    return TSUNDERE_GIFS[Math.floor(Math.random() * TSUNDERE_GIFS.length)];
}

// ─────────────────────────────────────────────
//  GIF PER /senpai (scelta a caso tra più link)
// ─────────────────────────────────────────────
// Metti qui i link delle tue GIF: ad ogni /senpai ne verrà mostrata
// una a caso tra quelle in lista.
const SENPAI_GIFS = [
    "https://i.imgur.com/BLdTwOV.gif",
];

function getRandomSenpaiGif() {
    return SENPAI_GIFS[Math.floor(Math.random() * SENPAI_GIFS.length)];
}

// ─────────────────────────────────────────────
//  GIF PER /catboy e /catgirl
// ─────────────────────────────────────────────
// 👉 METTI QUI I LINK DELLE TUE GIF. Ad ogni /catboy o /catgirl ne verrà
// mostrata una a caso tra quelle della lista corrispondente.
// Il link deve puntare DIRETTAMENTE al file (finire in .gif), non alla
// pagina di Imgur. Puoi aggiungerne quante vuoi, separate da virgola.
const CATBOY_GIFS = [
    "https://i.imgur.com/Ap6xcaa.gif",
];

const CATGIRL_GIFS = [
    "https://i.imgur.com/dsZv1sP.gif",
];

function getRandomCatGif(tipo) {
    const list = tipo === "catboy" ? CATBOY_GIFS : CATGIRL_GIFS;
    return list[Math.floor(Math.random() * list.length)];
}

// ─────────────────────────────────────────────
//  GIF PER /goodboy e /goodgirl
// ─────────────────────────────────────────────
// 👉 METTI QUI I LINK DELLE TUE GIF. Ad ogni /goodboy o /goodgirl ne verrà
// mostrata una a caso tra quelle della lista corrispondente.
// Il link deve puntare DIRETTAMENTE al file (finire in .gif), non alla
// pagina di Imgur. Puoi aggiungerne quante vuoi, separate da virgola.
// Se la lista è vuota il comando funziona lo stesso, solo senza GIF.
const GOODBOY_GIFS = [
    "https://i.imgur.com/dn1JeFC.gif",
];

const GOODGIRL_GIFS = [
    "https://i.imgur.com/jj5bxur.gif",
];

function getRandomGoodGif(tipo) {
    const list = tipo === "goodboy" ? GOODBOY_GIFS : GOODGIRL_GIFS;
    if (!list.length) return null;
    return list[Math.floor(Math.random() * list.length)];
}

// ─────────────────────────────────────────────
//  IMMAGINI Safebooru (rating:safe) — /waifu
// ─────────────────────────────────────────────
// Nota: usiamo SOLO rating:safe per stare tranquilli sui contenuti.
// Interroghiamo più tag correlati per ogni comando e uniamo i risultati
// per avere varietà. Ogni set di tag ha la propria cache in memoria,
// rinnovata periodicamente per non martellare l'API ad ogni comando.
const SAFEBOORU_EXCLUDE = "-guro -gore -loli -shota -child -lolicon";
const IMAGE_CACHE_TTL   = 30 * 60 * 1000; // 30 minuti

// Personaggi femminili molto noti/apprezzati nel fandom anime, usati come
// tag per pescare fanart di qualità. Combinati con rating:safe.
//
// NOTA: alcuni tag di serie molto recenti o di nicchia (es. Wistoria)
// potrebbero avere ancora poche fanart su Safebooru, quindi restituire
// spesso 0 risultati: non è un errore, il tag semplicemente contribuisce
// meno alla pool finale. Se noti che un personaggio non compare mai,
// verifica il tag esatto su https://safebooru.org/index.php?page=post&s=list&tags=NOME_TAG
const WAIFU_TAG_SETS = [
    // ── Wistoria: Wand and Sword ──
    `elfaria_albis_serfort rating:safe ${SAFEBOORU_EXCLUDE}`,
    `colette_loire rating:safe ${SAFEBOORU_EXCLUDE}`,
    `cerridwen_(wistoria) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `lihanna_(wistoria) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `iris_(wistoria) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `cariott_incindia_wiseman rating:safe ${SAFEBOORU_EXCLUDE}`,
    `ellenor_ljos_alf rating:safe ${SAFEBOORU_EXCLUDE}`,
    `clairie_serah rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Monster Musume ──
    `miia_(monster_musume) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `papi_(monster_musume) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `centorea_shianus rating:safe ${SAFEBOORU_EXCLUDE}`,
    `suu_(monster_musume) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `rachnera_arachnera rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Re:Zero ──
    `rem_(re:zero) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `emilia_(re:zero) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `ram_(re:zero) rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Sword Art Online ──
    `asuna_(sao) rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Attack on Titan ──
    `mikasa_ackerman rating:safe ${SAFEBOORU_EXCLUDE}`,
    `historia_reiss rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Darling in the Franxx ──
    `zero_two_(darling_in_the_franxx) rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Demon Slayer ──
    `nezuko_kamado rating:safe ${SAFEBOORU_EXCLUDE}`,
    `shinobu_kocho rating:safe ${SAFEBOORU_EXCLUDE}`,
    `mitsuri_kanroji rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Naruto ──
    `hinata_hyuga rating:safe ${SAFEBOORU_EXCLUDE}`,
    `sakura_haruno rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Kaguya-sama, Konosuba ──
    `chika_fujiwara rating:safe ${SAFEBOORU_EXCLUDE}`,
    `kaguya_shinomiya rating:safe ${SAFEBOORU_EXCLUDE}`,
    `megumin rating:safe ${SAFEBOORU_EXCLUDE}`,
    `aqua_(konosuba) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `darkness_(konosuba) rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Chainsaw Man ──
    `power_(chainsaw_man) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `makima_(chainsaw_man) rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Spy x Family ──
    `yor_forger rating:safe ${SAFEBOORU_EXCLUDE}`,
    `anya_forger rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Rising of the Shield Hero ──
    `raphtalia rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── My Dress-Up Darling ──
    `marin_kitagawa rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Fate series ──
    `saber_(fate) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `rin_tohsaka rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── One Piece ──
    `nami_(one_piece) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `nico_robin rating:safe ${SAFEBOORU_EXCLUDE}`,
    `boa_hancock rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Fairy Tail ──
    `lucy_heartfilia rating:safe ${SAFEBOORU_EXCLUDE}`,
    `erza_scarlet rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Bleach ──
    `rukia_kuchiki rating:safe ${SAFEBOORU_EXCLUDE}`,
    `orihime_inoue rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── My Hero Academia ──
    `ochako_uraraka rating:safe ${SAFEBOORU_EXCLUDE}`,
    `tsuyu_asui rating:safe ${SAFEBOORU_EXCLUDE}`,
    `momo_yaoyorozu rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Jujutsu Kaisen ──
    `nobara_kugisaki rating:safe ${SAFEBOORU_EXCLUDE}`,
    `maki_zenin rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Violet Evergarden ──
    `violet_evergarden rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── K-On! ──
    `yui_hirasawa rating:safe ${SAFEBOORU_EXCLUDE}`,
    `mio_akiyama rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Toradora ──
    `taiga_aisaka rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Oregairu ──
    `yukinoshita_yukino rating:safe ${SAFEBOORU_EXCLUDE}`,
    `yuigahama_yui rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Fruits Basket ──
    `honda_tohru rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Steins;Gate ──
    `makise_kurisu rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Code Geass ──
    `c.c._(code_geass) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `kallen_kouzuki rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Overlord ──
    `albedo_(overlord) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `shalltear_bloodfallen rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Dragon Ball ──
    `bulma rating:safe ${SAFEBOORU_EXCLUDE}`,
    `android_18 rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── That Time I Got Reincarnated as a Slime ──
    `shion_(tensei_shitara_slime_datta_ken) rating:safe ${SAFEBOORU_EXCLUDE}`,
    `milim_nava rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Mushoku Tensei ──
    `roxy_migurdia rating:safe ${SAFEBOORU_EXCLUDE}`,
    `eris_boreas_greyrat rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── DanMachi ──
    `hestia_(danmachi) rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Nisekoi ──
    `kirisaki_chitoge rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Toilet-Bound Hanako-kun ──
    `yugi_amane rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Horimiya ──
    `hori_kyouko rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Classroom of the Elite ──
    `kushida_kikyou rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Oshi no Ko ──
    `hoshino_ai rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Frieren ──
    `frieren rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Cardcaptor Sakura ──
    `kinomoto_sakura rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Sailor Moon ──
    `tsukino_usagi rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Miss Kobayashi's Dragon Maid ──
    `kobayashi-san_chi_no_maidragon rating:safe ${SAFEBOORU_EXCLUDE}`,
    `kanna_kamui rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Girls und Panzer ──
    `nishizumi_miho rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── High School DxD ──
    `rias_gremory rating:safe ${SAFEBOORU_EXCLUDE}`,
    `akeno_himejima rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── To Love Ru ──
    `lala_satalin_deviluke rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Nagatoro ──
    `hayase_nagatoro rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Rent-a-Girlfriend ──
    `mizuhara_chizuru rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Bakemonogatari ──
    `senjougahara_hitagi rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Death Note ──
    `amane_misa rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Fullmetal Alchemist ──
    `winry_rockbell rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── One Punch Man ──
    `tatsumaki rating:safe ${SAFEBOORU_EXCLUDE}`,
    `fubuki_(one-punch_man) rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Assassination Classroom ──
    `kayano_kaede rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── The Seven Deadly Sins ──
    `elizabeth_liones rating:safe ${SAFEBOORU_EXCLUDE}`,
    `diane_(nanatsu_no_taizai) rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Bocchi the Rock ──
    `gotou_hitori rating:safe ${SAFEBOORU_EXCLUDE}`,

    // ── Lycoris Recoil ──
    `nishikigi_chisato rating:safe ${SAFEBOORU_EXCLUDE}`,
    `inoue_takina rating:safe ${SAFEBOORU_EXCLUDE}`,
];

const imageCaches = new Map(); // cacheKey -> { list, at }

async function fetchImagesForTags(tags) {
    const url =
        "https://safebooru.org/index.php?page=dapi&s=post&q=index&json=1" +
        `&limit=100&tags=${encodeURIComponent(tags)}`;

    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 10_000);
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`Safebooru HTTP ${res.status}`);
        const data = await res.json();
        if (!Array.isArray(data)) return [];
        return data
            .filter(p => p?.rating === "safe" && p?.image && p?.directory)
            .map(p => ({
                url:    `https://safebooru.org/images/${p.directory}/${p.image}`,
                source: p.source || null,
                id:     p.id,
            }));
    } catch (err) {
        console.error(`[IMAGES] Errore fetch Safebooru (tags="${tags}"):`, err.message);
        return [];
    } finally {
        clearTimeout(timeoutId);
    }
}

async function fetchImagesForTagSets(tagSets) {
    const results = await Promise.all(tagSets.map(fetchImagesForTags));
    const merged   = new Map(); // dedup per id
    for (const list of results) {
        for (const img of list) merged.set(img.id, img);
    }
    return [...merged.values()];
}

async function getRandomImage(cacheKey, tagSets) {
    const now   = Date.now();
    const cache = imageCaches.get(cacheKey) ?? { list: [], at: 0 };

    if (!cache.list.length || (now - cache.at) > IMAGE_CACHE_TTL) {
        const fresh = await fetchImagesForTagSets(tagSets);
        if (fresh.length) {
            cache.list = fresh;
            cache.at   = now;
            imageCaches.set(cacheKey, cache);
        }
    }
    if (!cache.list.length) return null;
    return cache.list[Math.floor(Math.random() * cache.list.length)];
}

// ─────────────────────────────────────────────
//  ANIME RANDOM (AniList GraphQL API)
// ─────────────────────────────────────────────
// NOTA: inizialmente usavamo Jikan (wrapper di MyAnimeList), ma il suo
// endpoint di ricerca si è dimostrato spesso instabile (errori 504 anche
// sulle richieste più semplici). AniList è mantenuta meglio, non ha
// rate-limit aggressivi per un uso come il nostro e offre già un filtro
// nativo per genere, quindi passiamo a quella.
const ANILIST_URL = "https://graphql.anilist.co";

// Generi che AniList espone ma che vogliamo escludere per restare su
// contenuti sicuri per un server generico.
const ANIME_GENRE_EXCLUDE = new Set(["Hentai", "Ecchi"]);

async function anilistQuery(query, variables, retries = 2) {
    for (let attempt = 0; attempt <= retries; attempt++) {
        const controller = new AbortController();
        const timeoutId  = setTimeout(() => controller.abort(), 10_000);
        try {
            const res = await fetch(ANILIST_URL, {
                method:  "POST",
                headers: { "Content-Type": "application/json", "Accept": "application/json" },
                body:    JSON.stringify({ query, variables }),
                signal:  controller.signal,
            });
            if (!res.ok) {
                const retryable = res.status === 429 || res.status >= 500;
                if (retryable && attempt < retries) {
                    clearTimeout(timeoutId);
                    await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
                    continue;
                }
                throw new Error(`AniList HTTP ${res.status}`);
            }
            const json = await res.json();
            if (json.errors?.length) throw new Error(json.errors.map(e => e.message).join("; "));
            return json.data;
        } catch (err) {
            const isLast = attempt >= retries;
            if (!isLast && err.name !== "AbortError") {
                clearTimeout(timeoutId);
                await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
                continue;
            }
            console.error("[ANIME] Errore AniList:", err.message);
            return null;
        } finally {
            clearTimeout(timeoutId);
        }
    }
    return null;
}

// Lista di riserva, usata SOLO se AniList non risponde nemmeno dopo i retry.
const FALLBACK_GENRES = [
    "Action", "Adventure", "Comedy", "Drama", "Fantasy", "Horror",
    "Mahou Shoujo", "Mecha", "Music", "Mystery", "Psychological",
    "Romance", "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller",
].map(name => ({ name, value: name }));

let animeGenresCache = []; // [{ name: "Action", value: "Action" }, ...]

async function loadAnimeGenres() {
    const data = await anilistQuery("query { GenreCollection }", {});
    if (!data?.GenreCollection?.length) {
        console.warn("[ANIME] AniList irraggiungibile, uso la lista di generi di riserva.");
        animeGenresCache = FALLBACK_GENRES;
        return;
    }
    animeGenresCache = data.GenreCollection
        .filter(g => !ANIME_GENRE_EXCLUDE.has(g))
        .map(g => ({ name: g, value: g }))
        .sort((a, b) => a.name.localeCompare(b.name));
    console.log(`[ANIME] Caricati ${animeGenresCache.length} generi da AniList.`);
}

const ANIME_QUERY = `
query ($page: Int, $genre: String) {
    Page(page: $page, perPage: 25) {
        media(type: ANIME, isAdult: false, genre: $genre, sort: POPULARITY_DESC) {
            title { romaji english }
            description(asHtml: false)
            coverImage { large }
            genres
            episodes
            status
            averageScore
            siteUrl
        }
    }
}`;

const ANIME_CACHE_TTL = 60 * 60 * 1000; // 1 ora
const animeGenreCache = new Map(); // genere (o "__all__") -> { list, at }

async function getRandomAnime(genre) {
    // Chiave di cache unica: senza genere usiamo un "pool" generale.
    const cacheKey = genre || "__all__";
    const now       = Date.now();
    const cache     = animeGenreCache.get(cacheKey) ?? { list: [], at: 0 };

    if (!cache.list.length || (now - cache.at) > ANIME_CACHE_TTL) {
        // Pagina scelta a caso tra le prime 20 (25 anime a pagina =
        // pool di ~500 titoli) per avere varietà senza dover prima
        // interrogare AniList per sapere quante pagine esistono.
        const randomPage = Math.floor(Math.random() * 20) + 1;
        let data = await anilistQuery(ANIME_QUERY, { page: randomPage, genre: genre || null });
        if (!data?.Page?.media?.length && randomPage !== 1) {
            data = await anilistQuery(ANIME_QUERY, { page: 1, genre: genre || null });
        }
        if (data?.Page?.media?.length) {
            cache.list = data.Page.media;
            cache.at   = now;
            animeGenreCache.set(cacheKey, cache);
        }
        // Se AniList non risponde ma avevamo già una lista precedente
        // (anche scaduta), meglio riusare quella vecchia che restituire nulla.
    }

    if (!cache.list.length) return null;
    return cache.list[Math.floor(Math.random() * cache.list.length)] ?? null;
}

// ─────────────────────────────────────────────
//  CANZONE RANDOM (Deezer API, nessuna chiave richiesta)
// ─────────────────────────────────────────────
// Deezer espone gratuitamente l'elenco dei generi e, per ogni genere,
// la classifica dei brani e gli artisti più noti. Per avere varietà
// uniamo la classifica con le top track di alcuni artisti casuali del
// genere, poi teniamo il tutto in cache per un'ora.
const DEEZER_URL          = "https://api.deezer.com";
const SONG_CACHE_TTL      = 60 * 60 * 1000; // 1 ora
const SONG_ALLOW_EXPLICIT = true;           // metti false per escludere brani "explicit"

async function deezerGet(path) {
    const controller = new AbortController();
    const timeoutId  = setTimeout(() => controller.abort(), 10_000);
    try {
        const res = await fetch(`${DEEZER_URL}${path}`, { signal: controller.signal });
        if (!res.ok) throw new Error(`Deezer HTTP ${res.status}`);
        const json = await res.json();
        // Deezer risponde 200 anche in caso di errore, con un campo "error".
        if (json?.error) throw new Error(json.error.message || "Errore Deezer");
        return json;
    } catch (err) {
        const msg = err.name === "AbortError" ? "Timeout richiesta Deezer" : err.message;
        console.error(`[SONG] Errore Deezer (${path}):`, msg);
        return null;
    } finally {
        clearTimeout(timeoutId);
    }
}

// Lista di riserva, usata SOLO se Deezer non risponde.
const FALLBACK_SONG_GENRES = [
    { name: "Pop",         value: "132" },
    { name: "Rap/Hip Hop", value: "116" },
    { name: "Rock",        value: "152" },
    { name: "Dance",       value: "113" },
    { name: "R&B",         value: "165" },
    { name: "Alternative", value: "85"  },
    { name: "Electro",     value: "106" },
    { name: "Reggae",      value: "144" },
    { name: "Jazz",        value: "129" },
    { name: "Classica",    value: "98"  },
    { name: "Metal",       value: "464" },
    { name: "Latin Music", value: "197" },
    { name: "Country",     value: "84"  },
    { name: "Blues",       value: "153" },
    { name: "Soul & Funk", value: "169" },
];

let songGenresCache = []; // [{ name: "Pop", value: "132" }, ...]

async function loadSongGenres() {
    const data = await deezerGet("/genre");
    if (!data?.data?.length) {
        console.warn("[SONG] Deezer irraggiungibile, uso la lista di generi di riserva.");
        songGenresCache = FALLBACK_SONG_GENRES;
        return;
    }
    songGenresCache = data.data
        .filter(g => g.id !== 0) // 0 = "Tutti": lo usiamo di default quando non si sceglie nulla
        .map(g => ({ name: g.name, value: String(g.id) }))
        .sort((a, b) => a.name.localeCompare(b.name));
    console.log(`[SONG] Caricati ${songGenresCache.length} generi da Deezer.`);
}

async function buildSongPool(genreId) {
    const pool = [];

    const chart = await deezerGet(`/chart/${genreId}/tracks?limit=100`);
    if (chart?.data?.length) pool.push(...chart.data);

    // Per un genere specifico aggiungiamo anche le top track di 5 artisti a caso.
    if (genreId !== "0") {
        const artistsRes = await deezerGet(`/genre/${genreId}/artists`);
        const artists    = artistsRes?.data ?? [];
        const picked     = [...artists].sort(() => Math.random() - 0.5).slice(0, 5);
        const tops       = await Promise.all(
            picked.map(a => deezerGet(`/artist/${a.id}/top?limit=15`))
        );
        for (const t of tops) if (t?.data?.length) pool.push(...t.data);
    }

    // Dedup per id + filtri di sicurezza
    const unique = new Map();
    for (const t of pool) {
        if (!t?.id || !t.title || !t.link || !t.artist?.name) continue;
        if (!SONG_ALLOW_EXPLICIT && t.explicit_lyrics) continue;
        unique.set(t.id, t);
    }
    return [...unique.values()];
}

const songCache = new Map(); // genreId (o "0") -> { list, at }

async function getRandomSong(genreId) {
    const key   = genreId || "0";
    const now   = Date.now();
    const cache = songCache.get(key) ?? { list: [], at: 0 };

    if (!cache.list.length || (now - cache.at) > SONG_CACHE_TTL) {
        const fresh = await buildSongPool(key);
        if (fresh.length) {
            cache.list = fresh;
            cache.at   = now;
            songCache.set(key, cache);
        }
        // Se Deezer non risponde ma avevamo una lista precedente (anche
        // scaduta), meglio riusare quella vecchia che restituire nulla.
    }

    if (!cache.list.length) return null;
    return cache.list[Math.floor(Math.random() * cache.list.length)] ?? null;
}

// ─────────────────────────────────────────────
//  HELPERS
// ─────────────────────────────────────────────
// FIX: Constants.State.CONNECTED vale 2, non 1 (1 = NEARLY, uno stato
// transitorio). Con il vecchio controllo "=== 1" un nodo realmente
// connesso non veniva MAI riconosciuto come disponibile, causando
// errori intermittenti "Nessun nodo Lavalink disponibile" su /join e /play.
function getAvailableNode() {
    for (const node of shoukaku.nodes.values()) {
        if (node.state === Constants.State.CONNECTED) return node;
    }
    return null;
}

function describeNodeState(state) {
    switch (state) {
        case Constants.State.CONNECTED:    return "connected";
        case Constants.State.CONNECTING:   return "connecting";
        case Constants.State.NEARLY:       return "nearly";
        case Constants.State.RECONNECTING: return "reconnecting";
        case Constants.State.DISCONNECTING:return "disconnecting";
        default:                           return "disconnected";
    }
}

async function getMemberVoiceChannel(interaction) {
    try {
        const member = interaction.guild.members.cache.get(interaction.user.id)
                    ?? await interaction.guild.members.fetch(interaction.user.id);
        return member.voice?.channel ?? null;
    } catch { return null; }
}

async function ensurePlayer(guild, voiceChannel) {
    const state = getMusicState(guild.id);
    if (state.player && !state.player.destroyed) return state.player;
    if (!getAvailableNode())
        throw new Error("Nessun nodo Lavalink disponibile. Riprova tra qualche secondo.");

    const player = await shoukaku.joinVoiceChannel({
        guildId:   guild.id,
        channelId: voiceChannel.id,
        shardId:   guild.shardId ?? 0,
    });

    // FIX: log per confermare a quale nodo il player è effettivamente collegato
    console.log(`[MUSIC] Player collegato al nodo: ${player.node?.name ?? "sconosciuto"}`);

    player.on("end", () => {
        const s = getMusicState(guild.id);
        s.isPlaying = false;
        playNext(guild.id);
    });

    player.on("exception", (data) => {
        const s   = getMusicState(guild.id);
        const msg = data?.exception?.message ?? "Errore sconosciuto";
        console.error("[LAVALINK] Eccezione:", msg);
        s.isPlaying = false;

        const isYtBlock =
            msg.includes("Something broke") ||
            msg.includes("403")             ||
            msg.includes("429")             ||
            msg.includes("blocked")         ||
            msg.includes("Sign in")         ||
            msg.includes("unavailable")     ||
            msg.includes("requires login");

        if (isYtBlock) {
            const title = s.current?.title ?? "...";
            s.textChannel?.send(
                `⚠️ **YouTube ha bloccato questa traccia.**\n` +
                `Prova con \`/play\` scegliendo **SoundCloud** dal menu sorgente.`
            ).catch(() => {});
        } else {
            s.textChannel?.send("⚠️ Errore riproduzione. Salto alla prossima...").catch(() => {});
        }
        playNext(guild.id);
    });

    player.on("stuck", () => {
        const s = getMusicState(guild.id);
        s.isPlaying = false;
        playNext(guild.id);
    });

    player.on("closed", () => {
        const s = getMusicState(guild.id);
        s.player    = null;
        s.isPlaying = false;
    });

    state.player = player;
    return player;
}

// ─────────────────────────────────────────────
//  SLASH COMMANDS
// ─────────────────────────────────────────────
const commands = [
    new SlashCommandBuilder()
        .setName("news").setDescription("Mostra le ultime notizie ANSA")
        .addStringOption(o =>
            o.setName("categoria").setDescription("Filtra per categoria")
             .addChoices(
                { name: "Politica", value: "politica" },
                { name: "Economia", value: "economia" },
                { name: "Mondo",    value: "mondo"    },
                { name: "Cronaca",  value: "cronaca"  },
                { name: "Tutte",    value: "tutte"    },
             )
        ).toJSON(),
    new SlashCommandBuilder()
        .setName("play").setDescription("Riproduce una canzone")
        .addStringOption(o => o.setName("query").setDescription("URL o nome della canzone").setRequired(true))
        .addStringOption(o =>
            o.setName("sorgente").setDescription("Da dove cercare (default: YouTube)")
             .addChoices(
                { name: "🎵 YouTube",    value: "youtube"    },
                { name: "🎶 SoundCloud", value: "soundcloud" },
             )
        ).toJSON(),
    new SlashCommandBuilder().setName("skip")      .setDescription("Salta la canzone corrente").toJSON(),
    new SlashCommandBuilder().setName("stop")      .setDescription("Ferma e svuota la coda").toJSON(),
    new SlashCommandBuilder().setName("pause")     .setDescription("Mette in pausa").toJSON(),
    new SlashCommandBuilder().setName("resume")    .setDescription("Riprende la riproduzione").toJSON(),
    new SlashCommandBuilder().setName("queue")     .setDescription("Mostra la coda").toJSON(),
    new SlashCommandBuilder().setName("nowplaying").setDescription("Canzone in riproduzione").toJSON(),
    new SlashCommandBuilder().setName("shuffle")   .setDescription("Attiva/disattiva shuffle").toJSON(),
    new SlashCommandBuilder().setName("join")      .setDescription("Entra nel canale vocale").toJSON(),
    new SlashCommandBuilder().setName("leave")     .setDescription("Esci dal canale vocale").toJSON(),
    new SlashCommandBuilder()
        .setName("volume").setDescription("Imposta il volume (1-200)")
        .addIntegerOption(o => o.setName("valore").setDescription("Volume 1-200").setMinValue(1).setMaxValue(200).setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("loop").setDescription("Modalità loop")
        .addStringOption(o =>
            o.setName("modalita").setDescription("Tipo di loop").setRequired(true)
             .addChoices(
                { name: "Nessuno",     value: "none"  },
                { name: "Traccia",     value: "track" },
                { name: "Coda intera", value: "queue" },
             )
        ).toJSON(),
    new SlashCommandBuilder()
        .setName("chiedi").setDescription("Fai una domanda all'AI")
        .addStringOption(o => o.setName("domanda").setDescription("La tua domanda").setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("femboy").setDescription("Trasforma (scherzosamente) un utente in un femboy")
        .addUserOption(o => o.setName("utente").setDescription("L'utente da prendere in giro").setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("waifu").setDescription("Mostra una bella immagine di una waifu anime")
        .toJSON(),
    new SlashCommandBuilder()
        .setName("tsundere").setDescription("Trasforma (scherzosamente) un utente in una tsundere")
        .addUserOption(o => o.setName("utente").setDescription("L'utente da prendere in giro").setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("senpai").setDescription("Scegli qualcuno come tuo senpai")
        .addUserOption(o => o.setName("utente").setDescription("La persona da scegliere come senpai").setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("catboy").setDescription("Trasforma (scherzosamente) un utente in un CatBoy")
        .addUserOption(o => o.setName("utente").setDescription("L'utente da trasformare").setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("catgirl").setDescription("Trasforma (scherzosamente) un utente in una CatGirl")
        .addUserOption(o => o.setName("utente").setDescription("L'utente da trasformare").setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("goodboy").setDescription("Dì a qualcuno che è un good boy")
        .addUserOption(o => o.setName("utente").setDescription("Il good boy").setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("goodgirl").setDescription("Dì a qualcuna che è una good girl")
        .addUserOption(o => o.setName("utente").setDescription("La good girl").setRequired(true))
        .toJSON(),
    new SlashCommandBuilder()
        .setName("anime").setDescription("Consiglia un anime a caso")
        .addStringOption(o =>
            o.setName("genere")
             .setDescription("Filtra per genere (facoltativo, scrivi per cercare)")
             .setAutocomplete(true)
        ).toJSON(),
    new SlashCommandBuilder()
        .setName("song").setDescription("Consiglia una canzone a caso")
        .addStringOption(o =>
            o.setName("genere")
             .setDescription("Filtra per genere (facoltativo, scrivi per cercare)")
             .setAutocomplete(true)
        ).toJSON(),
];

// ─────────────────────────────────────────────
//  CLIENT & SHOUKAKU
// ─────────────────────────────────────────────
const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

const shoukaku = new Shoukaku(
    new Connectors.DiscordJS(client),
    LAVALINK_NODES,
    {
        moveOnDisconnect:  true,
        resumable:         false,
        reconnectTries:    5,
        reconnectInterval: 5,
        restTimeout:       15000,
    }
);

// FIX: i log di errore/watchdog venivano ripetuti identici ogni pochi
// secondi per un nodo down, intasando la console. Logghiamo ora solo
// quando lo stato/messaggio cambia davvero.
const lastNodeErrorMsg = new Map();

shoukaku.on("ready",      n     => console.log(`[LAVALINK] Connesso: ${n}`));
shoukaku.on("error",      (n,e) => {
    const msg = e?.message ?? "Errore sconosciuto";
    if (lastNodeErrorMsg.get(n) !== msg) {
        console.error(`[LAVALINK] Errore ${n}:`, msg);
        lastNodeErrorMsg.set(n, msg);
    }
});
shoukaku.on("disconnect", n     => console.warn(`[LAVALINK] Disconnesso: ${n}`));

client.once("ready", async () => {
    console.log(`[BOT] Online come ${client.user.tag}`);
    await loadAnimeGenres();
    await loadSongGenres();
    const rest = new REST({ version: "10" }).setToken(TOKEN);
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log("[BOT] Comandi registrati.");
});

// ─────────────────────────────────────────────
//  GESTIONE COMANDI
// ─────────────────────────────────────────────
client.on("interactionCreate", async (interaction) => {

    // ── Autocomplete /anime e /song genere ─────
    if (interaction.isAutocomplete()) {
        const focused = interaction.options.getFocused().toLowerCase();

        if (interaction.commandName === "anime") {
            const filtered = animeGenresCache
                .filter(g => g.name.toLowerCase().includes(focused))
                .slice(0, 25);
            await interaction.respond(
                filtered.map(g => ({ name: g.name, value: g.value }))
            ).catch(() => {});
        }

        if (interaction.commandName === "song") {
            const filtered = songGenresCache
                .filter(g => g.name.toLowerCase().includes(focused))
                .slice(0, 25);
            await interaction.respond(
                filtered.map(g => ({ name: g.name, value: g.value }))
            ).catch(() => {});
        }
        return;
    }

    if (!interaction.isChatInputCommand()) return;
    const { commandName, guild } = interaction;

    // ── /news ──────────────────────────────────
    if (commandName === "news") {
        await interaction.deferReply();
        const cat   = interaction.options.getString("categoria") || "tutte";
        const feeds = cat === "tutte" ? FEEDS : FEEDS.filter(f => f.label.toLowerCase() === cat);
        const embeds = [];
        for (const feed of feeds) {
            let parsed;
            try { parsed = await rssParser.parseURL(feed.url); } catch { continue; }
            for (const item of parsed.items.slice(0, 3)) {
                if (!item.link) continue;
                embeds.push(
                    new EmbedBuilder()
                        .setColor(feed.color)
                        .setTitle((item.title || "Notizia").slice(0, 256))
                        .setURL(item.link)
                        .setDescription((item.contentSnippet || "Nessuna descrizione.").slice(0, 300))
                        .setFooter({ text: `Tricolore News · ${feed.label}` })
                        .setTimestamp(item.pubDate ? new Date(item.pubDate) : new Date())
                );
                if (embeds.length >= 10) break;
            }
            if (embeds.length >= 10) break;
        }
        if (!embeds.length) { await interaction.editReply("⚠️ Nessuna notizia disponibile."); return; }
        await interaction.editReply({ embeds });
        return;
    }

    // ── /join ──────────────────────────────────
    if (commandName === "join") {
        const vc = await getMemberVoiceChannel(interaction);
        if (!vc) { await interaction.reply({ content: "❌ Devi essere in un canale vocale!", ephemeral: true }); return; }
        try {
            const state = getMusicState(guild.id);
            state.textChannel = interaction.channel;
            // Pulizia completa per evitare stati bloccati
            if (state.player) {
                try { await state.player.stopTrack(); } catch {}
                try { state.player.clean(); } catch {}
            }
            try { shoukaku.leaveVoiceChannel(guild.id); } catch {}
            state.player    = null;
            state.isPlaying = false;
            await new Promise(r => setTimeout(r, 800));
            await ensurePlayer(guild, vc);
            await interaction.reply(`🎙️ Entrato in **${vc.name}**!`);
        } catch (err) {
            await interaction.reply({ content: `❌ ${err.message}`, ephemeral: true });
        }
        return;
    }

    // ── /leave ─────────────────────────────────
    if (commandName === "leave") {
        const state = getMusicState(guild.id);
        if (!state.player || state.player.destroyed) {
            await interaction.reply({ content: "❌ Non sono in nessun canale vocale!", ephemeral: true }); return;
        }
        try { await state.player.stopTrack(); } catch {}
        shoukaku.leaveVoiceChannel(guild.id);
        musicStates.delete(guild.id);
        await interaction.reply("👋 Uscito dal canale vocale.");
        return;
    }

    // ── /play ──────────────────────────────────
    if (commandName === "play") {
        const query    = interaction.options.getString("query", true);
        const sorgente = interaction.options.getString("sorgente") ?? "youtube";
        await interaction.deferReply();
        const vc = await getMemberVoiceChannel(interaction);
        if (!vc) { await interaction.editReply("❌ Devi essere in un canale vocale!"); return; }
        try {
            const state = getMusicState(guild.id);
            state.textChannel = interaction.channel;
            await ensurePlayer(guild, vc);

            // Usa il nodo a cui il player è EFFETTIVAMENTE collegato,
            // non uno scelto a caso da getAvailableNode(). Prima, se il player
            // veniva connesso da Shoukaku a un nodo (es. self-hosted con OAuth),
            // ma la ricerca/resolve avveniva su un nodo diverso (es. un nodo
            // pubblico di terzi), la traccia trovata non era compatibile col
            // player -> riproduzione silenziosamente fallita.
            const node = state.player?.node ?? getAvailableNode();
            if (!node) { await interaction.editReply("❌ Nessun nodo audio disponibile."); return; }
            console.log(`[MUSIC] /play userà il nodo: ${node.name}`);

            // Logica ricerca: URL diretto → as-is | SoundCloud scelto → scsearch | default → ytsearch con fallback sc
            let searches;
            if (/^https?:\/\//.test(query)) {
                searches = [query];
            } else if (sorgente === "soundcloud") {
                searches = [`scsearch:${query}`];
            } else {
                searches = [`ytsearch:${query}`, `scsearch:${query}`];
            }

            let result     = null;
            let usedSource = "YouTube";
            for (const search of searches) {
                result = await node.rest.resolve(search).catch((err) => {
                    console.error(`[MUSIC] Errore resolve "${search}":`, err.message);
                    return null;
                });
                if (result?.data && result.loadType !== "error" && result.loadType !== "empty") {
                    usedSource = search.startsWith("scsearch") ? "SoundCloud" : "YouTube";
                    break;
                }
                if (result?.loadType === "error") {
                    console.error(`[MUSIC] loadType error per "${search}":`, JSON.stringify(result.data));
                }
                result = null;
            }

            if (!result?.data) { await interaction.editReply(`⚠️ Nessun risultato per: **${query}**`); return; }

            let tracks = [];
            if (result.loadType === "track")    tracks = [result.data];
            if (result.loadType === "search")   tracks = result.data.slice(0, 1);
            if (result.loadType === "playlist") tracks = result.data.tracks ?? [];
            if (!tracks.length) { await interaction.editReply(`⚠️ Nessun risultato per: **${query}**`); return; }

            for (const t of tracks) {
                state.queue.push({
                    encoded:     t.encoded,
                    title:       t.info.title,
                    uri:         t.info.uri,
                    duration:    t.info.length,
                    thumbnail:   t.info.artworkUrl
                                 ?? (t.info.sourceName === "youtube"
                                    ? `https://img.youtube.com/vi/${t.info.identifier}/hqdefault.jpg`
                                    : null),
                    requestedBy: interaction.user.username,
                    source:      usedSource,
                });
            }

            if (!state.isPlaying) {
                await interaction.editReply(
                    tracks.length > 1
                        ? `🎵 Playlist aggiunta: **${tracks.length} brani** da ${usedSource}. Avvio in corso...`
                        : `🎵 Caricamento: **${tracks[0].info.title}** (${usedSource})...`
                );
                await new Promise(r => setTimeout(r, 500));
                playNext(guild.id);
            } else {
                const t0 = tracks[0];
                await interaction.editReply({ embeds: [
                    new EmbedBuilder().setColor(0x1db954)
                        .setAuthor({ name: tracks.length > 1 ? `➕ Playlist aggiunta (${tracks.length} brani)` : "➕ Aggiunto alla coda" })
                        .setTitle(t0.info.title.slice(0, 256)).setURL(t0.info.uri)
                        .setThumbnail(t0.info.artworkUrl ?? null)
                        .addFields(
                            { name: "⏱ Durata",    value: formatDuration(t0.info.length), inline: true },
                            { name: "📋 Posizione", value: `#${state.queue.length}`,       inline: true },
                            { name: "🎵 Sorgente",  value: usedSource,                     inline: true },
                        )
                        .setFooter({ text: "Tricolore Music" }).setTimestamp()
                ]});
            }
        } catch (err) {
            console.error("[MUSIC] Errore /play:", err);
            await interaction.editReply(`❌ ${err.message}`);
        }
        return;
    }

    // ── /skip ──────────────────────────────────
    if (commandName === "skip") {
        const state = getMusicState(guild.id);
        if (!state.current) { await interaction.reply({ content: "❌ Nessuna canzone in riproduzione.", ephemeral: true }); return; }
        const title    = state.current.title;
        const prevLoop = state.loop;
        if (state.loop === "track") state.loop = "none";
        try { await state.player.stopTrack(); } catch {}
        state.loop = prevLoop;
        await interaction.reply(`⏭️ **${title}** saltata.`);
        return;
    }

    // ── /stop ──────────────────────────────────
    if (commandName === "stop") {
        const state = getMusicState(guild.id);
        state.queue     = [];
        state.loop      = "none";
        state.isPlaying = false;
        try { await state.player?.stopTrack(); } catch {}
        state.current = null;
        await interaction.reply("⏹️ Riproduzione fermata e coda svuotata.");
        return;
    }

    // ── /pause ─────────────────────────────────
    if (commandName === "pause") {
        const state = getMusicState(guild.id);
        if (!state.player || !state.isPlaying) { await interaction.reply({ content: "❌ Nessuna canzone in riproduzione.", ephemeral: true }); return; }
        if (state.player.paused) { await interaction.reply({ content: "❌ Già in pausa.", ephemeral: true }); return; }
        await state.player.setPaused(true);
        await interaction.reply("⏸️ Messo in pausa. Usa `/resume` per riprendere.");
        return;
    }

    // ── /resume ────────────────────────────────
    if (commandName === "resume") {
        const state = getMusicState(guild.id);
        if (!state.player?.paused) { await interaction.reply({ content: "❌ Non è in pausa.", ephemeral: true }); return; }
        await state.player.setPaused(false);
        await interaction.reply("▶️ Riproduzione ripresa!");
        return;
    }

    // ── /nowplaying ────────────────────────────
    if (commandName === "nowplaying") {
        const state = getMusicState(guild.id);
        if (!state.current) { await interaction.reply({ content: "❌ Nessuna canzone in riproduzione.", ephemeral: true }); return; }
        const t = state.current;
        await interaction.reply({ embeds: [
            new EmbedBuilder().setColor(0x1db954).setAuthor({ name: "🎵 Ora in riproduzione" })
                .setTitle(t.title.slice(0, 256)).setURL(t.uri).setThumbnail(t.thumbnail ?? null)
                .addFields(
                    { name: "⏱ Durata",       value: formatDuration(t.duration), inline: true },
                    { name: "👤 Richiesto da", value: t.requestedBy,              inline: true },
                    { name: "🔊 Volume",       value: `${state.volume}%`,         inline: true },
                    { name: "🔁 Loop",         value: state.loop,                 inline: true },
                    { name: "🔀 Shuffle",      value: state.shuffle ? "✅":"❌",  inline: true },
                    { name: "📋 In coda",      value: `${state.queue.length} brani`, inline: true },
                )
                .setFooter({ text: "Tricolore Music" }).setTimestamp()
        ]});
        return;
    }

    // ── /queue ─────────────────────────────────
    if (commandName === "queue") {
        const state = getMusicState(guild.id);
        if (!state.current && !state.queue.length) { await interaction.reply({ content: "📭 La coda è vuota.", ephemeral: true }); return; }
        const lines = [];
        if (state.current) lines.push(`**▶ In riproduzione:**\n[${state.current.title}](${state.current.uri}) · ${formatDuration(state.current.duration)}\n`);
        if (state.queue.length) {
            lines.push("**📋 Coda:**");
            state.queue.slice(0, 15).forEach((t, i) =>
                lines.push(`\`${i+1}.\` [${t.title.slice(0,50)}](${t.uri}) · ${formatDuration(t.duration)} · *${t.requestedBy}*`)
            );
            if (state.queue.length > 15) lines.push(`\n*...e altri ${state.queue.length - 15} brani*`);
        }
        await interaction.reply({ embeds: [
            new EmbedBuilder().setColor(0x1db954).setTitle("🎶 Coda musicale")
                .setDescription(lines.join("\n").slice(0, 4096))
                .addFields(
                    { name: "🔁 Loop",    value: state.loop,                inline: true },
                    { name: "🔀 Shuffle", value: state.shuffle ? "✅":"❌", inline: true },
                    { name: "🔊 Volume",  value: `${state.volume}%`,        inline: true },
                )
                .setFooter({ text: `${state.queue.length} brani in attesa · Tricolore Music` }).setTimestamp()
        ]});
        return;
    }

    // ── /volume ────────────────────────────────
    if (commandName === "volume") {
        const val   = interaction.options.getInteger("valore", true);
        const state = getMusicState(guild.id);
        state.volume = val;
        try { await state.player?.setGlobalVolume(val); } catch {}
        await interaction.reply(`🔊 Volume impostato a **${val}%**.`);
        return;
    }

    // ── /loop ──────────────────────────────────
    if (commandName === "loop") {
        const mod = interaction.options.getString("modalita", true);
        getMusicState(guild.id).loop = mod;
        const labels = { none: "🚫 Nessun loop", track: "🔂 Loop traccia", queue: "🔁 Loop coda" };
        await interaction.reply(`Loop impostato su: **${labels[mod]}**`);
        return;
    }

    // ── /shuffle ───────────────────────────────
    if (commandName === "shuffle") {
        const state   = getMusicState(guild.id);
        state.shuffle = !state.shuffle;
        await interaction.reply(state.shuffle ? "🔀 Shuffle **attivato**!" : "➡️ Shuffle **disattivato**.");
        return;
    }

    // ── /chiedi ────────────────────────────────
    if (commandName === "chiedi") {
        const domanda = interaction.options.getString("domanda", true);
        await interaction.deferReply();
        const risposta = await askAI(domanda) ?? "Non sono riuscito a rispondere, riprova tra poco!";
        const embed = new EmbedBuilder()
            .setColor(0x7289da)
            .setAuthor({ name: "🤖 Tricolore AI" })
            .setTitle(domanda.slice(0, 256))
            .setDescription(risposta.slice(0, 1024))
            .setFooter({ text: "Tricolore AI · Powered by Groq" })
            .setTimestamp();
        await interaction.editReply({ embeds: [embed] });
        return;
    }

    // ── /femboy ────────────────────────────────
    if (commandName === "femboy") {
        const target = interaction.options.getUser("utente", true);

        if (target.bot) {
            await interaction.reply({ content: "❌ Non puoi scegliere un bot!", ephemeral: true });
            return;
        }

        const embed = new EmbedBuilder()
            .setColor(0xff69b4)
            .setDescription(`✨ **${target.username}** è ufficialmente diventato/a un femboy! ✨`)
            .setImage(FEMBOY_GIF)
            .setFooter({ text: "Tricolore Bot" })
            .setTimestamp();

        await interaction.reply({ content: `<@${target.id}>`, embeds: [embed] });
        return;
    }

    // ── /waifu ─────────────────────────────────
    if (commandName === "waifu") {
        await interaction.deferReply();

        const img = await getRandomImage("waifu", WAIFU_TAG_SETS);
        if (!img) {
            await interaction.editReply("⚠️ Non sono riuscito a recuperare un'immagine, riprova tra poco.");
            return;
        }

        const embed = new EmbedBuilder()
            .setColor(0xffb6c1)
            .setAuthor({ name: "💖 Waifu del momento" })
            .setImage(img.url)
            .setFooter({ text: "Tricolore Bot · immagine via Safebooru (rating: safe)" })
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
        return;
    }

    // ── /tsundere ──────────────────────────────
    if (commandName === "tsundere") {
        const target = interaction.options.getUser("utente", true);

        if (target.bot) {
            await interaction.reply({ content: "❌ Non puoi scegliere un bot!", ephemeral: true });
            return;
        }

        const embed = new EmbedBuilder()
            .setColor(0xff4d6d)
            .setAuthor({ name: "😳 B-baka! Non è mica per te..." })
            .setDescription(`✨ **${target.username}** è ufficialmente diventato/a una tsundere! ✨`)
            .setImage(getRandomTsundereGif())
            .setFooter({ text: "Tricolore Bot" })
            .setTimestamp();

        await interaction.reply({ content: `<@${target.id}>`, embeds: [embed] });
        return;
    }

    // ── /senpai ────────────────────────────────
    if (commandName === "senpai") {
        const target = interaction.options.getUser("utente", true);

        if (target.bot) {
            await interaction.reply({ content: "❌ Non puoi scegliere un bot!", ephemeral: true });
            return;
        }

        if (target.id === interaction.user.id) {
            await interaction.reply({ content: "❌ Non puoi scegliere te stesso come senpai!", ephemeral: true });
            return;
        }

        const embed = new EmbedBuilder()
            .setColor(0xffa500)
            .setAuthor({ name: "🎓 Nuovo senpai notato!" })
            .setDescription(`✨ **${interaction.user.username}** ha scelto **${target.username}** come suo senpai! ✨`)
            .setImage(getRandomSenpaiGif())
            .setFooter({ text: "Tricolore Bot" })
            .setTimestamp();

        await interaction.reply({ content: `<@${target.id}>`, embeds: [embed] });
        return;
    }

    // ── /catboy e /catgirl ─────────────────────
    if (commandName === "catboy" || commandName === "catgirl") {
        const target = interaction.options.getUser("utente", true);

        if (target.bot) {
            await interaction.reply({ content: "❌ Non puoi scegliere un bot!", ephemeral: true });
            return;
        }

        const isBoy = commandName === "catboy";
        const label = isBoy ? "CatBoy" : "CatGirl";
        const emoji = isBoy ? "🐱" : "😺";

        const embed = new EmbedBuilder()
            .setColor(isBoy ? 0x5dade2 : 0xf78fb3)
            .setAuthor({ name: `${emoji} Nyaa~! Trasformazione completata!` })
            .setDescription(`✨ **${target.username}** è ufficialmente diventato/a ${isBoy ? "un" : "una"} **${label}**! ✨`)
            .setImage(getRandomCatGif(commandName))
            .setFooter({ text: "Tricolore Bot" })
            .setTimestamp();

        await interaction.reply({ content: `<@${target.id}>`, embeds: [embed] });
        return;
    }

    // ── /goodboy e /goodgirl ───────────────────
    if (commandName === "goodboy" || commandName === "goodgirl") {
        const target = interaction.options.getUser("utente", true);

        if (target.bot) {
            await interaction.reply({ content: "❌ Non puoi scegliere un bot!", ephemeral: true });
            return;
        }

        const isBoy = commandName === "goodboy";
        const label = isBoy ? "good boy" : "good girl";
        const emoji = isBoy ? "🐶" : "🐰";

        const embed = new EmbedBuilder()
            .setColor(isBoy ? 0x3498db : 0xff8fab)
            .setAuthor({ name: `${emoji} Bravo/a! Sei un ottimo elemento!` })
            .setDescription(`💖 **${interaction.user.username}** dice a **${target.username}**: sei un/a bravo/a **${label}**! 💖`)
            .setFooter({ text: "Tricolore Bot" })
            .setTimestamp();

        const gif = getRandomGoodGif(commandName);
        if (gif) embed.setImage(gif);

        await interaction.reply({ content: `<@${target.id}>`, embeds: [embed] });
        return;
    }

    // ── /anime ─────────────────────────────────
    if (commandName === "anime") {
        await interaction.deferReply();

        const genre = interaction.options.getString("genere");

        // Se l'utente ha scritto testo libero senza selezionare un
        // suggerimento dalla lista (es. l'autocomplete non ha fatto in
        // tempo a rispondere, o la cache dei generi era vuota al momento),
        // il valore non corrisponde a nessun genere reale. Meglio avvisare
        // qui che mandare una query con un genere inventato ad AniList.
        const validGenres = new Set(animeGenresCache.map(g => g.value));
        if (genre && !validGenres.has(genre)) {
            await interaction.editReply(
                `⚠️ Genere non riconosciuto: **${genre}**.\n` +
                `Scrivi nel campo "genere" e **seleziona un'opzione dalla lista** che appare, ` +
                `invece di scrivere testo libero e premere invio.`
            );
            return;
        }

        const anime = await getRandomAnime(genre);

        if (!anime) {
            await interaction.editReply("⚠️ Non sono riuscito a trovare un anime, riprova tra poco.");
            return;
        }

        const STATUS_LABELS = {
            FINISHED:        "✅ Concluso",
            RELEASING:       "📡 In corso",
            NOT_YET_RELEASED:"🔜 Non ancora uscito",
            CANCELLED:       "❌ Cancellato",
            HIATUS:          "⏸️ In pausa",
        };

        const titolo    = anime.title?.english || anime.title?.romaji || "Titolo sconosciuto";
        const sinossi   = (anime.description || "Nessuna descrizione disponibile.")
                            .replace(/<[^>]+>/g, "") // AniList a volte include tag tipo <br>
                            .slice(0, 600);
        const genresStr = (anime.genres ?? []).join(", ") || "N/D";
        const cover     = anime.coverImage?.large ?? null;
        const voto      = anime.averageScore ? `${(anime.averageScore / 10).toFixed(1)}/10` : "N/D";
        const stato     = STATUS_LABELS[anime.status] ?? anime.status ?? "N/D";

        const embed = new EmbedBuilder()
            .setColor(0x9b59b6)
            .setAuthor({ name: "📺 Consiglio anime" })
            .setTitle(titolo.slice(0, 256))
            .setURL(anime.siteUrl ?? null)
            .setDescription(sinossi)
            .setImage(cover)
            .addFields(
                { name: "⭐ Voto",    value: voto, inline: true },
                { name: "🎬 Episodi", value: anime.episodes ? `${anime.episodes}` : "N/D", inline: true },
                { name: "📅 Stato",   value: stato, inline: true },
                { name: "🏷️ Generi", value: genresStr.slice(0, 1024), inline: false },
            )
            .setFooter({ text: "Tricolore Bot · dati via AniList" })
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
        return;
    }

    // ── /song ──────────────────────────────────
    if (commandName === "song") {
        await interaction.deferReply();

        const genreId = interaction.options.getString("genere"); // ID Deezer oppure null

        // Stesso controllo di /anime: se l'utente scrive testo libero
        // senza scegliere un suggerimento, il valore non è un ID valido.
        const genre = genreId ? songGenresCache.find(g => g.value === genreId) : null;
        if (genreId && !genre) {
            await interaction.editReply(
                `⚠️ Genere non riconosciuto: **${genreId}**.\n` +
                `Scrivi nel campo "genere" e **seleziona un'opzione dalla lista** che appare, ` +
                `invece di scrivere testo libero e premere invio.`
            );
            return;
        }

        const song = await getRandomSong(genreId);
        if (!song) {
            await interaction.editReply("⚠️ Non sono riuscito a trovare una canzone, riprova tra poco.");
            return;
        }

        const playQuery = `${song.artist.name} - ${song.title}`;
        const embed = new EmbedBuilder()
            .setColor(0xa238ff)
            .setAuthor({ name: "🎧 Canzone consigliata" })
            .setTitle(song.title.slice(0, 256))
            .setURL(song.link)
            .setThumbnail(song.album?.cover_xl ?? song.album?.cover_big ?? null)
            .addFields(
                { name: "👤 Artista",  value: song.artist.name.slice(0, 1024),             inline: true },
                { name: "💿 Album",    value: (song.album?.title ?? "N/D").slice(0, 1024), inline: true },
                { name: "⏱ Durata",   value: formatDuration((song.duration ?? 0) * 1000), inline: true },
                { name: "🏷️ Genere",  value: genre?.name ?? "Tutti i generi",             inline: true },
                { name: "▶️ Vuoi ascoltarla?", value: `Usa \`/play query:${playQuery.slice(0, 150)}\``, inline: false },
            )
            .setFooter({ text: "Tricolore Bot · dati via Deezer" })
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
        return;
    }
});

// ─────────────────────────────────────────────
//  EXPRESS
// ─────────────────────────────────────────────
const app         = express();
const SERVICE_URL = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;

app.get("/",       (_req, res) => res.send("Tricolore Bot – Online ✅"));
app.get("/health", (_req, res) => {
    const nodeInfo = [...shoukaku.nodes.entries()].map(([name, node]) => ({
        name,
        state: describeNodeState(node.state),
        stats: node.stats ?? null,
    }));
    res.json({
        status:    "ok",
        uptime:    Math.floor(process.uptime()),
        nodes:     nodeInfo,
        timestamp: new Date().toISOString(),
    });
});

app.listen(PORT, () => console.log(`[EXPRESS] Porta ${PORT} | URL: ${SERVICE_URL}`));

// ─────────────────────────────────────────────
//  KEEP-ALIVE (ogni 14 minuti)
// ─────────────────────────────────────────────
const http  = require("http");
const https = require("https");

setInterval(() => {
    const lib = SERVICE_URL.startsWith("https") ? https : http;
    lib.get(`${SERVICE_URL}/health`, res => {
        console.log(`[KEEP-ALIVE] OK – status ${res.statusCode}`);
    }).on("error", err => console.warn("[KEEP-ALIVE] Fallito:", err.message));
}, 14 * 60 * 1000);

// ─────────────────────────────────────────────
//  NODE WATCHDOG (ogni 30 secondi)
// ─────────────────────────────────────────────
// FIX: il watchdog rimuoveva e riaggiungeva ogni nodo non CONNECTED, anche
// quelli in CONNECTING/RECONNECTING/NEARLY, interrompendo i tentativi di
// riconnessione già gestiti da Shoukaku (reconnectTries/reconnectInterval).
// Ora interviene solo su nodi assenti (rimossi da Shoukaku dopo aver esaurito
// i tentativi) o DISCONNECTED. Logghiamo solo il primo tentativo, poi restiamo
// silenziosi finché il nodo non torna connesso.
const watchdogWarned = new Set();

setInterval(async () => {
    for (const nodeConfig of LAVALINK_NODES) {
        const node = shoukaku.nodes.get(nodeConfig.name);

        // Nodo rimosso da Shoukaku (tentativi esauriti): rimettilo.
        if (!node) {
            if (!watchdogWarned.has(nodeConfig.name)) {
                console.warn(`[WATCHDOG] Nodo "${nodeConfig.name}" assente, lo riaggiungo...`);
                watchdogWarned.add(nodeConfig.name);
            }
            try { shoukaku.addNode(nodeConfig); }
            catch (err) { console.error(`[WATCHDOG] addNode "${nodeConfig.name}" fallito:`, err.message); }
            continue;
        }

        if (node.state === Constants.State.CONNECTED) {
            watchdogWarned.delete(nodeConfig.name);
            continue;
        }

        // Solo DISCONNECTED: CONNECTING / RECONNECTING / NEARLY li gestisce
        // già Shoukaku, rimuoverli qui interromperebbe i tentativi in corso.
        if (node.state === Constants.State.DISCONNECTED) {
            if (!watchdogWarned.has(nodeConfig.name)) {
                console.warn(`[WATCHDOG] Nodo "${nodeConfig.name}" disconnesso, riprovo...`);
                watchdogWarned.add(nodeConfig.name);
            }
            try {
                shoukaku.removeNode(nodeConfig.name);
                await new Promise(r => setTimeout(r, 500));
                shoukaku.addNode(nodeConfig);
            } catch (err) {
                console.error(`[WATCHDOG] Riconnessione "${nodeConfig.name}" fallita:`, err.message);
            }
        }
    }
}, 30 * 1000);

// ─────────────────────────────────────────────
//  RETRY PERIODICO GENERI ANIME (ogni 10 minuti)
// ─────────────────────────────────────────────
// Se all'avvio AniList era irraggiungibile e stiamo usando la lista di
// fallback, riprova periodicamente a scaricare la lista completa reale.
setInterval(async () => {
    if (animeGenresCache !== FALLBACK_GENRES) return; // già caricata quella vera
    console.log("[ANIME] Ritento il caricamento della lista generi reale da AniList...");
    await loadAnimeGenres();
}, 10 * 60 * 1000);

// ─────────────────────────────────────────────
//  RETRY PERIODICO GENERI CANZONI (ogni 10 minuti)
// ─────────────────────────────────────────────
setInterval(async () => {
    if (songGenresCache !== FALLBACK_SONG_GENRES) return; // già caricata quella vera
    console.log("[SONG] Ritento il caricamento della lista generi reale da Deezer...");
    await loadSongGenres();
}, 10 * 60 * 1000);

// ─────────────────────────────────────────────
//  GESTIONE ERRORI GLOBALI
// ─────────────────────────────────────────────
process.on("unhandledRejection", r => console.error("[UNHANDLED]", r));
process.on("uncaughtException",  e => console.error("[EXCEPTION]", e.message));

console.log("[DISCORD] Avvio tentativo di login...");

client.login(TOKEN)
    .then(() => {
        console.log("[DISCORD] Connessione Gateway avviata.");
    })
    .catch(error => {
        console.error("[DISCORD] LOGIN ERROR:", error);
    });

client.on("shardReady", id => {
    console.log(`[DISCORD] Shard ${id} pronto.`);
});

client.on("shardError", error => {
    console.error("[DISCORD] SHARD ERROR:", error);
});

client.on("error", error => {
    console.error("[DISCORD] CLIENT ERROR:", error);
});
