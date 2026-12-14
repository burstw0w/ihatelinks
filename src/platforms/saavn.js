const fs = require("fs");
const path = require("path");
const { execFile } = require("node:child_process");

const API = "https://saavn-home.8man.in/api";
const HEADERS = { "User-Agent": "Mozilla/5.0" };
const BITRATES = ["320", "160", "96"];

async function api(endpoint, params) {
    const url = new URL(API + endpoint);
    url.search = new URLSearchParams(params).toString();

    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`Saavn API ${endpoint}: HTTP ${res.status}`);
    const body = await res.json();
    if (!body.success) throw new Error(`Saavn API ${endpoint}: ${body.message || "failed"}`);
    return body.data;
}

function decodeEntities(text) {
    return String(text || "")
        .replace(/&quot;/g, "\"")
        .replace(/&#0?39;|&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
}

function artistNames(raw) {
    const names = (raw.artists?.primary || []).map(a => decodeEntities(a.name)).filter(Boolean);
    return names.join(", ");
}

function largestImage(raw) {
    const images = raw.image || [];
    return images.length ? images[images.length - 1].url : "";
}

function toSong(raw, trackNumber = 0) {
    const urls = {};
    for (const d of raw.downloadUrl || []) {
        if (d.url) urls[String(d.quality).replace("kbps", "")] = d.url;
    }
    return {
        id: raw.id,
        title: decodeEntities(raw.name),
        artist: artistNames(raw) || "Unknown Artist",
        album: decodeEntities(raw.album?.name),
        year: raw.year ? String(raw.year) : "",
        duration: Number(raw.duration) || 0,
        trackNumber,
        image: largestImage(raw),
        urls,
    };
}

function toAlbum(raw) {
    return {
        id: raw.id,
        title: decodeEntities(raw.name),
        artist: artistNames(raw) || "Various Artists",
        year: raw.year ? String(raw.year) : "",
        songCount: Number(raw.songCount) || 0,
        url: raw.url,
    };
}

function availableBitrates(song) {
    return BITRATES.filter(b => song.urls[b]);
}

async function searchSongs(query, limit = 5) {
    const data = await api("/search/songs", { query, limit: String(limit) });
    return (data.results || []).map(r => toSong(r)).filter(s => availableBitrates(s).length > 0);
}

async function searchAlbums(query, limit = 5) {
    const data = await api("/search/albums", { query, limit: String(limit) });
    return (data.results || []).map(toAlbum);
}

async function getAlbumSongs(albumId) {
    const data = await api("/albums", { id: albumId });
    return (data.songs || []).map((raw, i) => toSong(raw, i + 1)).filter(s => availableBitrates(s).length > 0);
}

async function fetchToFile(url, file) {
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024) throw new Error(`Empty file from ${url}`);
    await fs.promises.writeFile(file, buf);
}

function ffmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile("ffmpeg", ["-v", "error", "-y", ...args], (error, _stdout, stderr) => {
            if (error) reject(new Error(stderr || error.message));
            else resolve();
        });
    });
}

function safeName(text) {
    return text.replace(/[/\\?%*:|"<>\x00-\x1f]/g, "-").replace(/\s+/g, " ").trim().slice(0, 150);
}

function estimatedMB(song, bitrate) {
    return (song.duration * Number(bitrate)) / 8 / 1024 + 0.3;
}

function bitratesToTry(song, maxMB) {
    const allowed = availableBitrates(song);
    const first = allowed.findIndex(b => !song.duration || estimatedMB(song, b) < maxMB);
    return first === -1 ? allowed.slice(-1) : allowed.slice(first);
}

async function downloadSong(song, dir, bitrate) {
    const base = safeName(`${song.trackNumber ? String(song.trackNumber).padStart(2, "0") + ". " : ""}${song.artist} - ${song.title}`);
    const raw = path.join(dir, `${song.id}.raw.mp4`);
    const cover = path.join(dir, `${song.id}.jpg`);
    const out = path.join(dir, `${base}.m4a`);

    await fetchToFile(song.urls[bitrate], raw);

    let hasCover = false;
    if (song.image) {
        hasCover = await fetchToFile(song.image, cover).then(() => true, () => false);
    }

    const meta = [
        "-metadata", `title=${song.title}`,
        "-metadata", `artist=${song.artist}`,
        "-metadata", `album=${song.album}`,
        "-metadata", `date=${song.year}`,
    ];
    if (song.trackNumber) meta.push("-metadata", `track=${song.trackNumber}`);

    try {
        const inputs = hasCover ? ["-i", raw, "-i", cover, "-map", "0:a", "-map", "1", "-disposition:v", "attached_pic"] : ["-i", raw, "-map", "0:a"];
        await ffmpeg([...inputs, "-c", "copy", ...meta, out]);
    } catch (err) {
        console.error("ffmpeg tagging failed:", err.message);
        await fs.promises.rename(raw, out);
    }

    await fs.promises.rm(raw, { force: true });
    await fs.promises.rm(cover, { force: true });
    return out;
}

module.exports = {
    searchSongs,
    searchAlbums,
    getAlbumSongs,
    downloadSong,
    bitratesToTry,
};
