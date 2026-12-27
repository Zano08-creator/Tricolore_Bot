"use strict";

const { Constants } = require("shoukaku");

// Nodi pubblici: sono server di terzi e possono sparire in qualsiasi momento.
// Quelli senza errori nel log del 27/12/2026, più jirayu e vinster presi dalla
// lista di lavalink.darrennathanael.com. Nessuno è stato provato dal vivo.
const PUBLIC_NODES = [
    { name: "jirayu",          url: "lavalink.jirayu.net:443",       auth: "youshallnotpass",               secure: true  },
    { name: "vinster",         url: "freelavalinkvinster.in:443",    auth: "youshallnotpass",               secure: true  },
    { name: "trinium-nossl",   url: "lavalink.triniumhost.com:4333", auth: "free",                          secure: false },
    { name: "millohost",       url: "lava-v4.millohost.my.id:443",   auth: "https://discord.gg/mjS5J2K3ep", secure: true  },
    { name: "serenetia-v4",    url: "lavalinkv4.serenetia.com:443",  auth: "https://seretia.link/discord",   secure: true  },
    { name: "serenetia-v4-80", url: "lavalinkv4.serenetia.com:80",   auth: "https://seretia.link/discord",   secure: false },
];

const CHECK_EVERY = 30 * 1000;
const MAX_DELAY   = 30 * 60 * 1000;

function buildNodeList() {
    const nodes = [];
    const host  = process.env.LAVALINK_HOST;

    if (host) {
        const port = parseInt(process.env.LAVALINK_PORT || "443", 10);
        nodes.push({
            name:   "self-hosted",
            url:    `${host}:${port}`,
            auth:   process.env.LAVALINK_PASS || "youshallnotpass",
            secure: (process.env.LAVALINK_SSL ?? "true") !== "false",
        });
        console.log(`[CONFIG] Nodo self-hosted (priorità 1): ${host}:${port}`);
    } else {
        console.warn("[CONFIG] Nessun LAVALINK_HOST: uso solo nodi pubblici, instabili per natura.");
    }

    return nodes.concat(PUBLIC_NODES);
}

// Logga un solo errore per nodo, finché non torna connesso.
function attachNodeLogging(shoukaku) {
    const failed = new Set();

    shoukaku.on("ready", name => {
        failed.delete(name);
        console.log(`[LAVALINK] Connesso: ${name}`);
    });
    shoukaku.on("error", (name, err) => {
        if (failed.has(name)) return;
        failed.add(name);
        console.error(`[LAVALINK] ${name} non raggiungibile:`, err?.message ?? "errore sconosciuto");
    });
    // "disconnect" non viene loggato: il riepilogo del watchdog basta.
    shoukaku.on("disconnect", () => {});
}

// Ritenta i nodi caduti con attese crescenti: 1, 2, 4, 8, 16, 30 minuti.
function startWatchdog(shoukaku, nodeList) {
    const retry = new Map(); // nome -> { fails, nextAt }
    let lastSummary = "";

    return setInterval(() => {
        const now    = Date.now();
        const online = [];

        for (const config of nodeList) {
            const node = shoukaku.nodes.get(config.name);

            if (node?.state === Constants.State.CONNECTED) {
                retry.delete(config.name);
                online.push(config.name);
                continue;
            }
            // Tentativo già in corso: lo gestisce Shoukaku.
            if (node && node.state !== Constants.State.DISCONNECTED) continue;

            const info = retry.get(config.name) ?? { fails: 0, nextAt: 0 };
            if (now < info.nextAt) continue;

            info.fails++;
            info.nextAt = now + Math.min(CHECK_EVERY * 2 ** info.fails, MAX_DELAY);
            retry.set(config.name, info);

            try {
                if (node) shoukaku.removeNode(config.name);
                shoukaku.addNode(config);
            } catch (err) {
                console.error(`[WATCHDOG] "${config.name}":`, err.message);
            }
        }

        const summary = online.length
            ? `Nodi connessi ${online.length}/${nodeList.length}: ${online.join(", ")}`
            : "NESSUN nodo connesso: la musica non funzionerà. Serve un nodo self-hosted o nodi nuovi.";
        if (summary !== lastSummary) {
            console.log(`[WATCHDOG] ${summary}`);
            lastSummary = summary;
        }
    }, CHECK_EVERY);
}

module.exports = { buildNodeList, attachNodeLogging, startWatchdog };
