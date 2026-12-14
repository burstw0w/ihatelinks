const fs = require("fs");
const os = require("os");
const path = require("path");
const { searchSongs, searchAlbums, getAlbumSongs, downloadSong, pickBitrate, BITRATES } = require("../platforms/saavn");
const { getServerUploadLimit } = require("../utils/uploadLimit");
const { cleanup } = require("../utils/sendMedia");

const NUMBER_EMOJIS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];
const PICK_TIMEOUT_MS = 60_000;
const MAX_FILES_PER_MESSAGE = 10;

const ALBUM_WORDS = new Set(["album", "albums", "albumi", "албум", "албуми"]);
const SONG_WORDS = new Set(["song", "songs", "track", "pesma", "pjesma", "pesme", "песма", "песме", "пјесма"]);

function isDirectMention(msg, client) {
    const id = client.user?.id;
    return Boolean(id) && (msg.content.includes(`<@${id}>`) || msg.content.includes(`<@!${id}>`));
}

function parseRequest(msg, client) {
    const id = client.user.id;
    const text = msg.content.replace(new RegExp(`<@!?${id}>`, "g"), " ").replace(/\s+/g, " ").trim();
    const [first, ...rest] = text.split(" ");
    const word = (first || "").toLowerCase();

    if (ALBUM_WORDS.has(word)) return { type: "album", query: rest.join(" ").trim() };
    if (SONG_WORDS.has(word)) return { type: "song", query: rest.join(" ").trim() };
    return { type: "song", query: text };
}

function formatDuration(seconds) {
    const m = Math.floor(seconds / 60);
    const s = String(seconds % 60).padStart(2, "0");
    return `${m}:${s}`;
}

function describe(type, item) {
    const year = item.year ? ` (${item.year})` : "";
    if (type === "album") {
        const count = item.songCount ? ` · ${item.songCount} песама` : "";
        return `**${item.title}** — ${item.artist}${year}${count}`;
    }
    const album = item.album && item.album !== item.title ? ` · ${item.album}` : "";
    return `**${item.title}** — ${item.artist}${album}${year} · ${formatDuration(item.duration)}`;
}

async function askForPick(msg, type, results) {
    const lines = results.map((item, i) => `${NUMBER_EMOJIS[i]} ${describe(type, item)}`);
    const heading = type === "album" ? "Нађох ове албуме, бирај:" : "Нађох ове песме, бирај:";
    const listMsg = await msg.reply({ content: `${heading}\n${lines.join("\n")}` });

    const emojis = NUMBER_EMOJIS.slice(0, results.length);
    const collected = listMsg.awaitReactions({
        filter: (reaction, user) => user.id === msg.author.id && emojis.includes(reaction.emoji.name),
        max: 1,
        time: PICK_TIMEOUT_MS,
    });

    (async () => {
        for (const emoji of emojis) {
            await listMsg.react(emoji).catch(() => {});
        }
    })();

    const reaction = (await collected).first();
    if (!reaction) {
        await listMsg.edit({ content: "Нико ништа није изабрао, одох." }).catch(() => {});
        await listMsg.reactions.removeAll().catch(() => {});
        return { listMsg, choice: null };
    }

    await listMsg.reactions.removeAll().catch(() => {});
    return { listMsg, choice: results[emojis.indexOf(reaction.emoji.name)] };
}

async function fileSizeMB(file) {
    return (await fs.promises.stat(file)).size / (1024 * 1024);
}

async function downloadFitting(song, dir, limitMB) {
    const first = pickBitrate(song, limitMB);
    for (const bitrate of BITRATES.slice(BITRATES.indexOf(first))) {
        const file = await downloadSong(song, dir, bitrate);
        const sizeMB = await fileSizeMB(file);
        if (sizeMB < limitMB) return { file, sizeMB };
        await fs.promises.rm(file, { force: true });
    }
    return null;
}

async function downloadAndPost(msg, status, dir, title, songs, limitMB) {
    const skipped = [];
    let batch = [];
    let batchMB = 0;
    let posted = 0;

    const flush = async () => {
        if (batch.length === 0) return;
        const content = posted === 0 ? `<@${msg.author.id}> качи ${title}` : undefined;
        await msg.channel.send({ content, files: batch });
        posted += batch.length;
        await cleanup(batch);
        batch = [];
        batchMB = 0;
    };

    for (const [i, song] of songs.entries()) {
        if (songs.length > 1) {
            await status.edit({ content: `Скидам ${title}… ${i + 1}/${songs.length}` }).catch(() => {});
        }

        let result = null;
        try {
            result = await downloadFitting(song, dir, limitMB);
        } catch (err) {
            console.error(`Saavn download failed for ${song.title}:`, err.message);
        }
        if (!result) {
            skipped.push(song.title);
            continue;
        }

        if (batch.length >= MAX_FILES_PER_MESSAGE || batchMB + result.sizeMB >= limitMB) {
            await flush();
        }
        batch.push(result.file);
        batchMB += result.sizeMB;
    }
    await flush();

    return { posted, skipped };
}

async function handleMusicMention(msg, client) {
    const { type, query } = parseRequest(msg, client);
    if (!query) {
        await msg.reply({ content: "Шта да тражим? Нпр. `@бот album saturation` или `@бот song kesariya`" });
        return;
    }

    console.log(`Saavn ${type} search: ${query}`);
    const results = type === "album" ? await searchAlbums(query, NUMBER_EMOJIS.length) : await searchSongs(query, NUMBER_EMOJIS.length);
    if (results.length === 0) {
        await msg.reply({ content: "Ништа нисам нашао јебигони." });
        return;
    }

    const { listMsg, choice } = await askForPick(msg, type, results);
    if (!choice) return;

    const limitMB = await getServerUploadLimit(client, msg.guildId);
    const title = `**${choice.title}** — ${choice.artist}`;
    await listMsg.edit({ content: `Скидам ${title}…` }).catch(() => {});

    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "saavn_"));
    try {
        const songs = type === "album" ? await getAlbumSongs(choice.id) : [choice];
        if (songs.length === 0) {
            await listMsg.edit({ content: "Овај албум нема ништа што може да се скине." }).catch(() => {});
            return;
        }

        const { posted, skipped } = await downloadAndPost(msg, listMsg, dir, title, songs, limitMB);

        if (posted === 0) {
            await listMsg.edit({ content: "Нисам успео ништа да скинем." }).catch(() => {});
            return;
        }
        if (skipped.length > 0) {
            await msg.channel.send({ content: `Нисам успео да скинем: ${skipped.join(", ")}` });
        }
        await listMsg.delete().catch(() => {});
    } finally {
        await cleanup([dir]);
    }
}

module.exports = {
    handleMusicMention,
    isDirectMention,
};
