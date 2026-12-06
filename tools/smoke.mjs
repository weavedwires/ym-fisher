#!/usr/bin/env node
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COOKIE_FILE = process.env.YM_COOKIE_FILE || '/tmp/ymcookie.txt';
const MODE = process.env.MODE || 'recursive';
const DEPTH = Number(process.env.DEPTH || 1);
const ARTIST_ID = process.env.ARTIST_ID || '21163977';
const ALBUM_ID = process.env.ALBUM_ID || '36634895';
const ALBUM_LIMIT = Number(process.env.LIMIT_ALBUMS || 3);
const ARTIST_ALBUM_LIMIT = Number(process.env.LIMIT_ARTIST_ALBUMS || 2);

const cookie = fs.readFileSync(COOKIE_FILE, 'utf8').trim();
const realFetch = globalThis.fetch;
const fakeAudio = new Uint8Array(128 * 1024).fill(7);
const calls = { albums: [], files: [], removed: [] };

globalThis.self = globalThis;
globalThis.URL.createObjectURL = () => 'blob:stub';
globalThis.URL.revokeObjectURL = () => {};

globalThis.fetch = async (url, options = {}) => {
    const address = String(url);
    if (address.startsWith('https://api.music.yandex.ru')) {
        return realFetch(address, {
            ...options,
            headers: { ...(options.headers || {}), cookie }
        });
    }
    if (/file-download-info/.test(address)) {
        return {
            ok: true,
            status: 200,
            text: async () => '<download-info><host>fake-audio.local</host><path>/com/mp3/0/fake</path><ts>123</ts><s>abc</s></download-info>'
        };
    }
    if (/avatars/.test(address)) {
        return {
            ok: true,
            status: 200,
            headers: new Map([['content-type', 'image/jpeg']]),
            arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer
        };
    }
    if (/muzofond|hitmotop/.test(address)) {
        const name = address.includes('muzofond') ? 'muzofond' : 'hitmotop';
        if (process.env.HANG === name) {
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => resolve({ ok: true, status: 200, text: async () => '<html></html>' }), 60000);
                if (options.signal) {
                    options.signal.addEventListener('abort', () => {
                        clearTimeout(timer);
                        const error = new Error('aborted');
                        error.name = 'AbortError';
                        reject(error);
                    });
                }
            });
        }
        return { ok: true, status: 200, text: async () => '<html></html>' };
    }
    return { ok: true, status: 200, arrayBuffer: async () => fakeAudio.buffer.slice(0) };
};

const store = {
    settings: {
        folder: 'YandexMusic',
        threshold: 0.72,
        workers: 2,
        sourceTimeout: 2000,
        preferLossless: false,
        skipDone: true,
        depth: 1
    }
};

let listener = null;

if (process.env.FAKE_FOLDER) {
    store.folderIndex = {
        at: Date.now(),
        base: 'YandexMusic',
        files: ['YandexMusic/Каспер/Русич/Каспер - Русич.mp3']
    };
}

globalThis.browser = {
    storage: {
        local: {
            get: async (key) => ({ [key]: store[key] }),
            set: async (patch) => Object.assign(store, patch)
        }
    },
    runtime: {
        sendMessage: async () => undefined,
        onMessage: { addListener: (handler) => { listener = handler; } }
    },
    downloads: {
        download: async ({ filename }) => {
            calls.files.push(filename);
            return calls.files.length;
        },
        search: async () => calls.files.map((file, index) => ({
            id: index + 1,
            filename: `/home/user/Downloads/${file}`,
            state: 'complete',
            exists: !calls.removed.includes(file)
        }))
    },
    tabs: {
        query: async () => [{ id: 1, active: true, url: 'https://music.yandex.ru/' }],
        sendMessage: async (tabId, message) => page(message)
    }
};

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

for (const script of manifest.background.scripts) {
    vm.runInThisContext(fs.readFileSync(path.join(ROOT, script), 'utf8'));
}

const { YandexApi, DownloadItem } = globalThis.FisherYm;
const { MessageType } = globalThis.FisherUtil;
const api = YandexApi.shared();

let likedCache = null;

async function liked() {
    if (!likedCache) likedCache = await api.likedPlaylist();
    return likedCache;
}

async function page(message) {
    if (message.type === MessageType.COLLECT_PLAYLIST) {
        const plain = (await liked()).plain;
        plain.tracks = plain.tracks.slice(0, 3);
        plain.trackCount = plain.tracks.length;
        return plain;
    }
    if (message.type === MessageType.COLLECT_LIKED) {
        const playlist = await liked();
        return {
            title: playlist.title,
            trackCount: playlist.trackCount,
            albums: playlist.albums.slice(0, ALBUM_LIMIT).map((album) => album.plain)
        };
    }
    if (message.type === MessageType.COLLECT_ARTIST) {
        const artistId = message.ref && /^\d+$/.test(message.ref) ? message.ref : ARTIST_ID;
        return (await api.artist(artistId)).plain;
    }
    if (message.type === MessageType.ARTIST_ALBUMS) {
        const found = await api.artistAlbums(message.artistId);
        return {
            albums: found.albums.slice(0, ARTIST_ALBUM_LIMIT).map((album) => album.plain),
            total: found.total
        };
    }
    if (message.type === MessageType.ALBUM_TRACKS) {
        calls.albums.push(message.albumId);
        const content = await api.albumTracks(message.albumId);
        return {
            album: content.album.plain,
            tracks: content.tracks.map((track) => track.plain)
        };
    }
    if (message.type === MessageType.DOWNLOAD_INFO) {
        const items = await api.downloadItems(message.trackId, message.preferLossless);
        return {
            chosen: DownloadItem.pick(items, message.preferLossless).plain,
            count: items.length
        };
    }
    return { error: `unknown ${message.type}` };
}

function ask(request) {
    return new Promise((resolve) => listener(request, {}, resolve));
}

await new Promise((resolve) => setTimeout(resolve, 300));

function enqueue() {
    if (MODE === 'folder') {
        return ask({
            type: MessageType.SAVE_FOLDER,
            files: [
                'YandexMusic/Каспер/Русич/Каспер - Русич.mp3',
                'YandexMusic/Каспер/Русич/Каспер - Русич.flac',
                'Фото/отпуск.jpg',
                'Другое/Чужой трек.mp3'
            ]
        });
    }
    if (MODE === 'playlist') {
        return ask({ type: MessageType.START, target: { type: 'playlist', key: 'playlist:me:3', ownerLogin: 'me', kind: 3 } });
    }
    if (MODE === 'artist') {
        return ask({ type: MessageType.START, target: { type: 'artist', key: `artist:${ARTIST_ID}`, artistId: ARTIST_ID } });
    }
    if (MODE === 'album') {
        return ask({ type: MessageType.START, target: { type: 'album', key: `album:${ALBUM_ID}`, albumId: ALBUM_ID } });
    }
    if (MODE === 'queue') {
        return Promise.all([
            ask({ type: MessageType.START, target: { type: 'album', key: `album:${ALBUM_ID}`, albumId: ALBUM_ID } }),
            ask({ type: MessageType.START, target: { type: 'playlist', key: 'playlist:me:3', ownerLogin: 'me', kind: 3 } })
        ]).then(async (replies) => {
            if (process.env.CANCEL_SECOND) {
                await ask({ type: MessageType.CANCEL, id: replies[1].job.id });
            }
            return replies;
        });
    }
    return ask({ type: MessageType.START_RECURSIVE, depth: DEPTH });
}

function busy(jobs) {
    return jobs.filter((job) => job.status === 'waiting' || job.status === 'running');
}

async function cycle(label) {
    const before = calls.files.length;
    const started = Date.now();
    const reply = await enqueue();
    console.log(`${label}: поставлено ${JSON.stringify(reply)}`);
    if (reply && reply.error) process.exit(1);

    let previous = '';
    for (let tick = 0; tick < 600; tick += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const snapshot = await ask({ type: MessageType.GET_SNAPSHOT, probe: true });
        const jobs = snapshot.jobs || [];
        const active = jobs.find((job) => job.status === 'running');
        const progress = (active && active.progress) || {};
        const line = jobs.map((job) => `${job.kind}:${job.label || '—'}:${job.status}`).join(' | ')
            + (active ? ` >> альбом ${progress.albumIndex || 0}/${progress.albumTotal || 0} трек ${progress.trackIndex || 0}/${progress.trackTotal || 0} готово ${active.stats.done}` : '');
        if (line !== previous) {
            console.log(`[${label}] ${line}`);
            previous = line;
        }
        if (!busy(jobs).length) break;
    }

    const snapshot = await ask({ type: MessageType.GET_SNAPSHOT, probe: true });
    const jobs = snapshot.jobs || [];    console.log(`${label}: ${JSON.stringify(jobs.map((job) => ({ kind: job.kind, label: job.label, status: job.status, stats: job.stats, errors: job.errors })))}`);
    console.log(`${label}: файлов ${calls.files.length - before} за ${((Date.now() - started) / 1000).toFixed(1)} с`);
    return jobs;
}

await cycle('прогон');
if (Number(process.env.REPEAT) > 1) {
    if (process.env.RESET_DONE) store.done = {};
    if (process.env.REMOVE_FILE) calls.removed.push(process.env.REMOVE_FILE);
    await cycle('повтор');
}

[...new Set(calls.files)].slice(0, 12).forEach((file) => console.log('  ', file));

if (MODE === 'folder') {
    const state = await ask({ type: MessageType.GET_STATE });
    console.log('состояние папки:', JSON.stringify(state.folder));
    console.log('снимок:', JSON.stringify(store.folderIndex));
}

process.exit(0);
