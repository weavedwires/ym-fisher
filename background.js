(function () {
    'use strict';

    const browser = globalThis.browser;
    const { Clock, DownloadPath, MessageType, JobKind, JobStatus } = self.FisherUtil;
    const { Id3Tagger } = self.FisherId3;
    const { Muzofond, Hitmotop, PirateSearch } = self.FisherSources;
    const { Codec, Track, Album, Artist, DownloadItem, DownloadLink, YandexApi } = self.FisherYm;
    const { WorkerPool } = self.FisherQueue;

    class TrackStatus {
        static WAITING = 'wait';
        static WORKING = 'working';
        static DONE = 'ok';
        static FAILED = 'fail';
    }

    class Phase {
        static LIKED = 'liked';
        static ARTIST = 'artist';
        static ALBUMS = 'albums';
        static DOWNLOAD = 'download';
    }

    class Origin {
        static PIRATE = 'pirate';
        static YANDEX = 'yandex';
    }

    class Stage {
        static SEARCH = 'search';
        static YANDEX = 'yandex';
        static SKIPPED = 'skip';
        static FAILED = 'fail';
    }

    class Settings {
        static DEFAULTS = {
            threshold: 0.72,
            preferLossless: false,
            folder: 'YandexMusic',
            skipDone: true,
            workers: 2,
            sourceTimeout: 2000,
            depth: 1
        };

        static KEYS = Object.keys(Settings.DEFAULTS);

        #values;

        constructor(values) {
            this.#values = { ...Settings.DEFAULTS, ...(values || {}) };
        }

        static async load() {
            const stored = await browser.storage.local.get('settings');
            return new Settings(stored.settings);
        }

        get threshold() {
            return Number(this.#values.threshold) || Settings.DEFAULTS.threshold;
        }

        get preferLossless() {
            return Boolean(this.#values.preferLossless);
        }

        get folder() {
            return this.#values.folder || Settings.DEFAULTS.folder;
        }

        get skipDone() {
            return this.#values.skipDone !== false;
        }

        get workers() {
            return Math.max(1, Number(this.#values.workers) || Settings.DEFAULTS.workers);
        }

        get sourceTimeout() {
            return Math.max(200, Number(this.#values.sourceTimeout) || Settings.DEFAULTS.sourceTimeout);
        }

        get plain() {
            const values = {};
            Settings.KEYS.forEach((key) => {
                values[key] = this.#values[key];
            });
            return values;
        }

        async patch(values) {
            const clean = {};
            Settings.KEYS.forEach((key) => {
                if (values && values[key] !== undefined) clean[key] = values[key];
            });
            this.#values = { ...this.#values, ...clean };
            await browser.storage.local.set({ settings: this.plain });
            return this.plain;
        }
    }

    class DoneRegistry {
        #files = {};
        #dirty = false;
        #timer = null;

        async load() {
            const stored = await browser.storage.local.get('done');
            this.#files = stored.done || {};
            return this;
        }

        has(id) {
            return Boolean(this.#files[id]);
        }

        ids() {
            return Object.keys(this.#files);
        }

        async prune(index) {
            if (!index || !index.loaded || !index.size) return 0;
            let removed = 0;
            Object.keys(this.#files).forEach((id) => {
                const entry = this.#files[id];
                if (entry && entry.file && index.has(entry.file)) return;
                delete this.#files[id];
                removed += 1;
            });
            if (removed) await this.flush();
            return removed;
        }

        record(id, entry) {
            this.#files[id] = entry;
            this.#schedule();
        }

        async clear() {
            this.#files = {};
            await browser.storage.local.set({ done: {} });
        }

        async flush() {
            if (this.#timer) {
                clearTimeout(this.#timer);
                this.#timer = null;
            }
            this.#dirty = false;
            await browser.storage.local.set({ done: this.#files });
        }

        #schedule() {
            this.#dirty = true;
            if (this.#timer) return;
            this.#timer = setTimeout(() => {
                this.#timer = null;
                if (!this.#dirty) return;
                this.#dirty = false;
                browser.storage.local.set({ done: this.#files });
            }, 2000);
        }
    }

    class DownloadIndex {
        #folders = new Map();
        #loaded = false;

        static #normalize(path) {
            return String(path || '').replace(/\\/g, '/');
        }

        static #baseOf(path) {
            const name = DownloadIndex.#normalize(path).split('/').pop() || '';
            return name.replace(/\.(mp3|flac)$/i, '').replace(/ \(\d+\)$/, '').toLowerCase();
        }

        static #folderOf(path) {
            return DownloadIndex.#normalize(path).split('/').slice(0, -1).join('/');
        }

        get loaded() {
            return this.#loaded;
        }

        get size() {
            return this.#folders.size;
        }

        async load() {
            try {
                const items = (await browser.downloads.search({})) || [];
                items.forEach((item) => {
                    if (item.state !== 'complete' || item.exists === false) return;
                    this.#add(item.filename);
                });
                const stored = await browser.storage.local.get('folderIndex');
                const snapshot = stored.folderIndex;
                if (snapshot && Array.isArray(snapshot.files)) {
                    snapshot.files.forEach((path) => this.#add(path));
                }
                this.#loaded = true;
            } catch (error) {
                console.warn('downloads index:', error.message);
                this.#loaded = false;
            }
            return this;
        }

        #add(path) {
            const normalized = DownloadIndex.#normalize(path);
            const base = DownloadIndex.#baseOf(normalized);
            const folder = DownloadIndex.#folderOf(normalized);
            if (!base || !folder) return;
            const known = this.#folders.get(base);
            if (known) known.add(folder);
            else this.#folders.set(base, new Set([folder]));
        }

        has(relativePath) {
            if (!this.#loaded) return false;
            const folders = this.#folders.get(DownloadIndex.#baseOf(relativePath));
            if (!folders) return false;
            const folder = DownloadIndex.#folderOf(relativePath);
            for (const known of folders) {
                if (known === folder || known.endsWith(`/${folder}`)) return true;
            }
            return false;
        }
    }

    class Stats {
        #total = 0;
        #done = 0;
        #pirate = 0;
        #yandex = 0;
        #failed = 0;
        #skipped = 0;

        reset() {
            this.#total = 0;
            this.#done = 0;
            this.#pirate = 0;
            this.#yandex = 0;
            this.#failed = 0;
            this.#skipped = 0;
        }

        set total(value) {
            this.#total = Number(value) || 0;
        }

        get total() {
            return this.#total;
        }

        addPirate() {
            this.#done += 1;
            this.#pirate += 1;
        }

        addYandex() {
            this.#done += 1;
            this.#yandex += 1;
        }

        addSkipped() {
            this.#done += 1;
            this.#skipped += 1;
        }

        addFailed() {
            this.#failed += 1;
        }

        syncTotal() {
            this.#total = this.#done + this.#failed;
        }

        get plain() {
            return {
                total: this.#total,
                done: this.#done,
                fromPirate: this.#pirate,
                fromYandex: this.#yandex,
                failed: this.#failed,
                skipped: this.#skipped
            };
        }
    }

    class Progress {
        #phase = Phase.LIKED;
        #likedTracks = 0;
        #artistIndex = 0;
        #artistTotal = 0;
        #albumIndex = 0;
        #albumTotal = 0;
        #trackIndex = 0;
        #trackTotal = 0;

        liked(trackCount) {
            this.#phase = Phase.LIKED;
            this.#likedTracks = Number(trackCount) || 0;
        }

        artistAlbums() {
            this.#phase = Phase.ARTIST;
        }

        startAlbums(albumCount) {
            this.#phase = Phase.ALBUMS;
            this.#albumTotal = Number(albumCount) || 0;
        }

        albums(albumCount) {
            this.#albumTotal = Number(albumCount) || 0;
        }

        startArtists(artistCount) {
            this.#artistTotal = Number(artistCount) || 0;
        }

        stepArtist(index) {
            this.#artistIndex = Number(index) || 0;
        }

        startDownload(albumCount) {
            this.#phase = Phase.DOWNLOAD;
            this.#albumIndex = 0;
            this.#albumTotal = Number(albumCount) || 0;
            this.#trackIndex = 0;
            this.#trackTotal = 0;
        }

        startAlbum(index, albumCount, trackCount) {
            this.#albumIndex = Number(index) || 0;
            this.#albumTotal = Number(albumCount) || 0;
            this.#trackIndex = 0;
            this.#trackTotal = Number(trackCount) || 0;
        }

        albumTracks(trackCount) {
            this.#trackTotal = Number(trackCount) || 0;
        }

        settleTrack() {
            this.#trackIndex += 1;
        }

        get plain() {
            return {
                phase: this.#phase,
                likedTracks: this.#likedTracks,
                artistIndex: this.#artistIndex,
                artistTotal: this.#artistTotal,
                albumIndex: this.#albumIndex,
                albumTotal: this.#albumTotal,
                trackIndex: this.#trackIndex,
                trackTotal: this.#trackTotal
            };
        }
    }

    class Publisher {
        static #send(payload) {
            browser.runtime.sendMessage(payload).catch(() => {});
        }

        static state(snapshot) {
            Publisher.#send({ type: MessageType.STATE, snapshot });
        }

        static jobs(snapshot) {
            Publisher.#send({ type: MessageType.STATE, snapshot });
        }

        static track(id, status) {
            Publisher.#send({ type: MessageType.STATUS, id, status });
        }

        static statuses(statuses) {
            Publisher.#send({ type: MessageType.STATUSES, statuses });
        }
    }

    class Job {
        static #sequence = 0;
        #id;
        #kind;
        #target;
        #depth;
        #label;
        #status = JobStatus.WAITING;
        #stats = new Stats();
        #progress = new Progress();
        #current = [];
        #errors = [];
        #playlist = null;
        #artist = null;
        #album = null;
        #stopped = false;
        #startedAt = null;
        #finishedAt = null;
        #onChange;

        constructor({ kind, target, depth, label, onChange }) {
            Job.#sequence += 1;
            this.#id = `job-${Job.#sequence}`;
            this.#kind = kind;
            this.#target = target ? { ...target } : null;
            this.#depth = Number(depth) || 0;
            this.#label = label || '';
            this.#onChange = onChange || null;
        }

        get id() {
            return this.#id;
        }

        get kind() {
            return this.#kind;
        }

        get target() {
            return this.#target;
        }

        get depth() {
            return this.#depth;
        }

        get status() {
            return this.#status;
        }

        get stats() {
            return this.#stats;
        }

        get progress() {
            return this.#progress;
        }

        get stopped() {
            return this.#stopped;
        }

        get waiting() {
            return this.#status === JobStatus.WAITING;
        }

        get running() {
            return this.#status === JobStatus.RUNNING;
        }

        begin() {
            this.#status = JobStatus.RUNNING;
            this.#stopped = false;
            this.#startedAt = Clock.now();
            this.#finishedAt = null;
            this.#stats.reset();
            this.#progress = new Progress();
            this.#current = [];
            this.#errors = [];
            this.#changed();
        }

        finish() {
            if (this.#status === JobStatus.RUNNING) this.#status = JobStatus.DONE;
            this.#finishedAt = Clock.now();
            this.#current = [];
            this.#changed();
        }

        fail(message) {
            this.error('прогон', message);
            this.#status = JobStatus.FAILED;
            this.#finishedAt = Clock.now();
            this.#current = [];
            this.#changed();
        }

        cancel() {
            this.#stopped = true;
            if (this.#status === JobStatus.WAITING || this.#status === JobStatus.RUNNING) {
                this.#status = JobStatus.STOPPED;
                this.#finishedAt = Clock.now();
                this.#current = [];
            }
            this.#changed();
        }

        stop() {
            this.#stopped = true;
        }

        error(where, message) {
            this.#errors.push({ track: where, error: message });
        }

        touch() {
            this.#changed();
        }

        current(track, stage) {
            const entry = { id: track.id, artist: track.artist, title: track.title, stage };
            this.#current = [entry, ...this.#current.filter((item) => item.id !== track.id)].slice(0, 4);
            this.#changed();
        }

        setAlbum(album) {
            this.#album = album
                ? { id: album.id, title: album.title, artist: album.artistLine }
                : null;
            this.#changed();
        }

        setArtist(artist) {
            this.#artist = artist ? { id: artist.id, name: artist.name } : null;
            this.#changed();
        }

        setPlaylist(playlist) {
            this.#playlist = {
                title: playlist.title,
                owner: playlist.owner,
                kind: playlist.kind,
                total: playlist.trackCount
            };
            this.#changed();
        }

        #changed() {
            if (this.#onChange) this.#onChange();
        }

        #title() {
            if (this.#label) return this.#label;
            if (this.#artist) return this.#artist.name;
            if (this.#playlist) return this.#playlist.title;
            if (this.#album) return this.#album.title;
            return '';
        }

        get plain() {
            return {
                id: this.#id,
                kind: this.#kind,
                target: this.#target,
                depth: this.#depth,
                label: this.#label || this.#title(),
                status: this.#status,
                stats: this.#stats.plain,
                progress: this.#progress.plain,
                album: this.#album,
                artist: this.#artist,
                playlist: this.#playlist,
                errors: this.#errors.slice(-3),
                startedAt: this.#startedAt,
                finishedAt: this.#finishedAt
            };
        }
    }

    class JobQueue {
        #jobs = [];
        #runner;
        #onChange;
        #pumping = false;

        constructor({ runner, onChange }) {
            this.#runner = runner;
            this.#onChange = onChange;
        }

        get list() {
            return [...this.#jobs];
        }

        get active() {
            return this.#jobs.find((job) => job.status === JobStatus.RUNNING) || null;
        }

        get waiting() {
            return this.#jobs.filter((job) => job.status === JobStatus.WAITING).length;
        }

        find(key) {
            return this.#jobs.find((job) => job.target
                && job.target.key === key
                && (job.status === JobStatus.WAITING || job.status === JobStatus.RUNNING)) || null;
        }

        findById(id) {
            return this.#jobs.find((job) => job.id === id) || null;
        }

        add(job) {
            this.#jobs.push(job);
            this.#changed();
            this.#pump();
            return job;
        }

        #changed() {
            if (this.#onChange) this.#onChange();
        }

        async #pump() {
            if (this.#pumping) return;
            this.#pumping = true;
            try {
                for (;;) {
                    const job = this.#jobs.find((item) => item.status === JobStatus.WAITING);
                    if (!job) break;
                    job.begin();
                    try {
                        await this.#runner(job);
                        if (job.status === JobStatus.RUNNING) job.finish();
                    } catch (error) {
                        job.fail(error.message);
                    }
                }
            } finally {
                this.#pumping = false;
            }
        }
    }

    class StatusBoard {
        #statuses = {};
        #version = 0;

        clear() {
            this.#statuses = {};
            this.#version += 1;
        }

        reset(tracks) {
            this.#statuses = {};
            tracks.forEach((track) => {
                this.#statuses[track.id] = TrackStatus.WAITING;
            });
            this.#version += 1;
        }

        set(id, status) {
            this.#statuses[id] = status;
            this.#version += 1;
            Publisher.track(id, status);
        }

        announce() {
            this.#version += 1;
            Publisher.statuses(this.merged(null));
        }

        merged(done) {
            const merged = { ...this.#statuses };
            if (done) {
                done.ids().forEach((id) => {
                    if (!merged[id]) merged[id] = TrackStatus.DONE;
                });
            }
            return merged;
        }

        snapshot(sinceVersion, done, probe) {
            const changed = !probe && sinceVersion !== this.#version;
            return {
                version: this.#version,
                statuses: changed ? this.merged(done) : null
            };
        }
    }

    class PageBridge {
        #tabId = null;

        async #tab() {
            if (this.#tabId) {
                const tabs = (await browser.tabs.query({})) || [];
                if (tabs.some((tab) => tab.id === this.#tabId)) return this.#tabId;
                this.#tabId = null;
            }
            const tab = await TabLocator.yandexTab();
            if (!tab) throw new Error('открой вкладку music.yandex.ru');
            this.#tabId = tab.id;
            return this.#tabId;
        }

        async #request(message) {
            const tabId = await this.#tab();
            let response = null;
            try {
                response = await browser.tabs.sendMessage(tabId, message);
            } catch (error) {
                this.#tabId = null;
                throw error;
            }
            if (!response) throw new Error('страница не ответила');
            if (response.error) throw new Error(response.error);
            return response;
        }

        async playlist(target) {
            const response = await this.#request({ type: MessageType.COLLECT_PLAYLIST, target });
            return {
                title: response.title,
                owner: response.owner,
                kind: response.kind,
                trackCount: response.trackCount,
                tracks: (response.tracks || []).map((track) => Track.fromPlain(track))
            };
        }

        async likedAlbums() {
            const response = await this.#request({ type: MessageType.COLLECT_LIKED });
            return {
                title: response.title || 'Мне нравится',
                trackCount: response.trackCount || 0,
                albums: (response.albums || []).map((album) => Album.fromPlain(album))
            };
        }

        async artistAlbums(artistId) {
            const response = await this.#request({ type: MessageType.ARTIST_ALBUMS, artistId });
            return (response.albums || []).map((album) => Album.fromPlain(album));
        }

        async albumTracks(albumId) {
            const response = await this.#request({ type: MessageType.ALBUM_TRACKS, albumId });
            return {
                album: Album.fromPlain(response.album),
                tracks: (response.tracks || []).map((track) => Track.fromPlain(track))
            };
        }

        async artist(ref) {
            const response = await this.#request({ type: MessageType.COLLECT_ARTIST, ref });
            return new Artist(response);
        }

        async downloadItem(trackId, preferLossless) {
            const response = await this.#request({
                type: MessageType.DOWNLOAD_INFO,
                trackId,
                preferLossless
            });
            return new DownloadItem(response.chosen);
        }
    }

    class AudioBytes {
        static MINIMUM = 64 * 1024;

        static async of(url) {
            const response = await fetch(url, { credentials: 'omit', redirect: 'follow' });
            if (!response.ok) throw new Error(`audio ${response.status}`);
            const buffer = await response.arrayBuffer();
            if (buffer.byteLength < AudioBytes.MINIMUM) {
                throw new Error(`audio too small (${buffer.byteLength})`);
            }
            return new Uint8Array(buffer);
        }
    }

    class Downloads {
        static #REVOKE_DELAY = 120000;

        static async save(bytes, filename, codec) {
            const url = URL.createObjectURL(new Blob([bytes], { type: Codec.mimeOf(codec) }));
            try {
                return await browser.downloads.download({
                    url,
                    filename,
                    conflictAction: 'uniquify',
                    saveAs: false
                });
            } finally {
                setTimeout(() => URL.revokeObjectURL(url), Downloads.#REVOKE_DELAY);
            }
        }
    }

    class YandexAudio {
        #bridge;

        constructor(bridge) {
            this.#bridge = bridge;
        }

        async link(trackId, preferLossless) {
            const item = await this.#bridge.downloadItem(trackId, preferLossless);
            const response = await fetch(item.infoUrl, { credentials: 'omit' });
            if (!response.ok) throw new Error(`download-info xml ${response.status}`);
            return { url: DownloadLink.fromXml(await response.text()), codec: item.codec };
        }

        async bytes(track, preferLossless) {
            const link = await this.link(track.id, preferLossless);
            return { bytes: await AudioBytes.of(link.url), codec: link.codec };
        }
    }

    class TrackDownloader {
        #settings;
        #sources;
        #job;
        #statuses;
        #done;
        #index;
        #yandex;
        #api = YandexApi.shared();

        constructor({ settings, sources, job, statuses, done, index, bridge }) {
            this.#settings = settings;
            this.#sources = sources;
            this.#job = job;
            this.#statuses = statuses;
            this.#done = done;
            this.#index = index || new DownloadIndex();
            this.#yandex = new YandexAudio(bridge);
        }

        async download(track, folderPath) {
            if (this.#job.stopped) return;

            if (this.#settings.skipDone && this.#alreadyDownloaded(track, folderPath)) {
                this.#job.stats.addSkipped();
                this.#job.current(track, Stage.SKIPPED);
                this.#statuses.set(track.id, TrackStatus.DONE);
                return;
            }

            if (!track.available) {
                this.#reject(track, 'недоступен в каталоге');
                return;
            }

            this.#statuses.set(track.id, TrackStatus.WORKING);
            this.#job.current(track, Stage.SEARCH);

            let audio = await this.#fromPirate(track);
            let codec = Codec.MP3;

            if (!audio) {
                this.#job.current(track, Stage.YANDEX);
                try {
                    const fetched = await this.#yandex.bytes(track, this.#settings.preferLossless);
                    audio = { bytes: fetched.bytes, match: null };
                    codec = fetched.codec;
                } catch (error) {
                    this.#reject(track, error.message);
                    return;
                }
            }

            const bytes = codec === Codec.FLAC ? audio.bytes : await this.#tagged(track, audio.bytes);
            const filename = folderPath.file(track, Codec.extensionOf(codec));

            try {
                await Downloads.save(bytes, filename, codec);
            } catch (error) {
                this.#reject(track, `save ${filename}: ${error.message}`);
                return;
            }

            const origin = audio.match ? Origin.PIRATE : Origin.YANDEX;
            this.#done.record(track.id, {
                file: filename,
                source: origin,
                at: Clock.now(),
                match: audio.match ? audio.match.summary : null
            });
            if (audio.match) this.#job.stats.addPirate();
            else this.#job.stats.addYandex();
            this.#statuses.set(track.id, TrackStatus.DONE);
            this.#job.current(track, origin);
        }

        async #fromPirate(track) {
            const match = await this.#sources.best(track, this.#settings.threshold);
            if (!match) return null;
            try {
                return { bytes: await AudioBytes.of(match.candidate.url), match };
            } catch (error) {
                console.warn('pirate download failed:', error.message);
                return null;
            }
        }

        async #tagged(track, bytes) {
            const cover = await this.#api.cover(track.coverUri, '600x600').catch(() => null);
            return Id3Tagger.tag(bytes, track.tagFields, cover);
        }

        #alreadyDownloaded(track, folderPath) {
            if (this.#done.has(track.id)) return true;
            if (!this.#index.loaded) return false;
            return this.#index.has(folderPath.file(track, Codec.MP3));
        }

        #reject(track, message) {
            this.#job.stats.addFailed();
            this.#job.error(`${track.artist} - ${track.title}`, message);
            this.#statuses.set(track.id, TrackStatus.FAILED);
            this.#job.current(track, Stage.FAILED);
        }
    }

    class Runner {
        #bridge;
        #settings;
        #job;
        #statuses;
        #done;
        #downloader;
        #pool = null;

        constructor(context) {
            this.#bridge = context.bridge;
            this.#settings = context.settings;
            this.#job = context.job;
            this.#statuses = context.statuses;
            this.#done = context.done;
            this.#downloader = context.downloader;
        }

        get bridge() {
            return this.#bridge;
        }

        get settings() {
            return this.#settings;
        }

        get job() {
            return this.#job;
        }

        get statuses() {
            return this.#statuses;
        }

        get done() {
            return this.#done;
        }

        get downloader() {
            return this.#downloader;
        }

        stop() {
            if (this.#pool) this.#pool.stop();
        }

        downloadAll(tracks, folderPath) {
            return new Promise((resolve) => {
                const pool = new WorkerPool({ concurrency: this.settings.workers });
                this.#pool = pool;
                pool
                    .onError((error) => {
                        this.job.stats.addFailed();
                        this.job.error('очередь', error.message);
                    })
                    .onSettled(() => {
                        this.job.progress.settleTrack();
                        if (this.job.kind === JobKind.LIKED || this.job.kind === JobKind.ARTIST) {
                            this.job.stats.syncTotal();
                        }
                        this.job.touch();
                    })
                    .onDrain(() => {
                        this.#pool = null;
                        resolve();
                    });
                tracks.forEach((track) => pool.push(() => this.downloader.download(track, folderPath)));
                pool.start().catch(() => resolve());
            });
        }

        async downloadAlbums(albums, fixedArtist) {
            const available = albums.filter((album) => album.available !== false);
            const root = DownloadPath.root(this.settings.folder);
            this.job.progress.startDownload(available.length);
            this.job.touch();

            for (let index = 0; index < available.length; index += 1) {
                if (this.job.stopped) break;
                const meta = available[index];
                this.job.progress.startAlbum(index + 1, available.length, meta.trackCount);
                this.job.setAlbum(meta);

                let content = null;
                try {
                    content = await this.bridge.albumTracks(meta.id);
                } catch (error) {
                    this.job.error(`альбом ${meta.title}`, error.message);
                    continue;
                }
                if (!content.tracks.length) {
                    this.job.error(`альбом ${meta.title}`, 'в альбоме нет треков');
                    continue;
                }

                const artistName = fixedArtist || content.album.artistLine || content.tracks[0].artist;
                const folderPath = root
                    .child(artistName, 'Unknown')
                    .child(content.album.title, 'album');
                this.job.progress.albumTracks(content.tracks.length);
                await this.downloadAll(content.tracks, folderPath);
            }
        }

        async run() {
            throw new Error('режим выгрузки не задан');
        }
    }

    class PlaylistRunner extends Runner {
        #target;

        constructor(context, target) {
            super(context);
            this.#target = target;
        }

        async run() {
            const playlist = await this.bridge.playlist(this.#target);
            this.job.setPlaylist(playlist);
            this.job.stats.total = playlist.trackCount;
            this.job.touch();
            this.statuses.reset(playlist.tracks);
            this.statuses.announce();

            const folderPath = DownloadPath.root(this.settings.folder).child(playlist.title, 'playlist');
            await this.downloadAll(playlist.tracks, folderPath);
        }
    }

    class LikedRunner extends Runner {
        #depth;

        constructor(context, depth) {
            super(context);
            this.#depth = depth;
        }

        async run() {
            const liked = await this.bridge.likedAlbums();
            const albums = new Map();
            liked.albums.forEach((album) => {
                if (album && album.id) albums.set(album.id, album);
            });
            this.job.progress.liked(liked.trackCount);
            this.job.progress.startAlbums(albums.size);
            this.job.touch();

            if (this.#depth >= 2) await this.#expandByArtists(albums);
            if (this.job.stopped) return;

            await this.downloadAlbums([...albums.values()]);
        }

        async #expandByArtists(albums) {
            const artistIds = [];
            const known = new Set();
            albums.forEach((album) => {
                album.artistIds.forEach((id) => {
                    if (known.has(id)) return;
                    known.add(id);
                    artistIds.push(id);
                });
            });

            this.job.progress.startArtists(artistIds.length);
            this.job.touch();

            for (let index = 0; index < artistIds.length; index += 1) {
                if (this.job.stopped) return;
                this.job.progress.stepArtist(index + 1);
                this.job.touch();
                try {
                    await Clock.wait(120);
                    const found = await this.bridge.artistAlbums(artistIds[index]);
                    found.forEach((album) => {
                        if (album.id && !albums.has(album.id)) albums.set(album.id, album);
                    });
                } catch (error) {
                    this.job.error(`артист ${artistIds[index]}`, error.message);
                }
                this.job.progress.albums(albums.size);
                this.job.touch();
            }
        }
    }

    class ArtistRunner extends Runner {
        #ref;

        constructor(context, ref) {
            super(context);
            this.#ref = ref;
        }

        async run() {
            this.job.progress.artistAlbums();
            this.job.touch();

            const artist = await this.bridge.artist(this.#ref);
            this.job.setArtist(artist);

            const albums = await this.bridge.artistAlbums(artist.id);
            if (this.job.stopped) return;

            await this.downloadAlbums(albums, artist.name);
        }
    }

    class AlbumRunner extends Runner {
        #albumId;

        constructor(context, albumId) {
            super(context);
            this.#albumId = albumId;
        }

        async run() {
            const content = await this.bridge.albumTracks(this.#albumId);
            if (!content.tracks.length) throw new Error('в альбоме нет треков');

            this.job.setAlbum(content.album);
            this.job.stats.total = content.tracks.length;
            this.job.progress.startDownload(1);
            this.job.progress.startAlbum(1, 1, content.tracks.length);
            this.job.touch();

            const artistName = content.album.artistLine || content.tracks[0].artist;
            const folderPath = DownloadPath.root(this.settings.folder)
                .child(artistName, 'Unknown')
                .child(content.album.title, 'album');
            await this.downloadAll(content.tracks, folderPath);
        }
    }

    class TabLocator {
        static async yandexTab() {
            const tabs = (await browser.tabs.query({ url: 'https://music.yandex.ru/*' })) || [];
            return tabs.find((tab) => tab.active) || tabs[0] || null;
        }

        static async activeTab() {
            const tabs = (await browser.tabs.query({ active: true, currentWindow: true })) || [];
            return tabs[0] || null;
        }
    }

    class Engine {
        #done = new DoneRegistry();
        #index = new DownloadIndex();
        #statuses = new StatusBoard();
        #settings = null;
        #runner = null;
        #queue;

        constructor() {
            this.#queue = new JobQueue({
                runner: (job) => this.#execute(job),
                onChange: () => this.publish()
            });
        }

        get statuses() {
            return this.#statuses;
        }

        get done() {
            return this.#done;
        }

        async init() {
            await this.#done.load();
            return this;
        }

        async settings() {
            this.#settings = await Settings.load();
            return this.#settings;
        }

        async patchSettings(values) {
            const settings = await this.settings();
            return settings.patch(values);
        }

        async resetDone() {
            await this.#done.clear();
            this.#statuses.clear();
            this.#statuses.announce();
        }

        async folderSnapshot() {
            const stored = await browser.storage.local.get('folderIndex');
            const snapshot = stored.folderIndex;
            if (!snapshot || !Array.isArray(snapshot.files)) return { at: null, files: 0 };
            return { at: snapshot.at || null, files: snapshot.files.length };
        }

        async saveFolderSnapshot(paths) {
            const settings = await this.settings();
            const base = String(settings.folder || '').replace(/^[\\/]+|[\\/]+$/g, '');
            const files = (paths || [])
                .map((path) => String(path || '').replace(/\\/g, '/'))
                .filter((path) => /\.(mp3|flac)$/i.test(path))
                .filter((path) => !base
                    || path.startsWith(`${base}/`)
                    || path.includes(`/${base}/`));
            const snapshot = { at: Clock.now(), base, files };
            await browser.storage.local.set({ folderIndex: snapshot });
            return { at: snapshot.at, files: files.length };
        }

        snapshot() {
            const active = this.#queue.active;
            return {
                jobs: this.#queue.list.map((job) => job.plain),
                active: active ? active.id : null,
                waiting: this.#queue.waiting
            };
        }

        publish() {
            Publisher.jobs(this.snapshot());
        }

        enqueue(kind, target, depth, label) {
            const existing = target && target.key ? this.#queue.find(target.key) : null;
            if (existing) return existing.plain;
            const job = new Job({
                kind,
                target,
                depth,
                label,
                onChange: () => this.publish()
            });
            this.#queue.add(job);
            return job.plain;
        }

        cancel(id) {
            const job = this.#queue.findById(id);
            if (!job) return false;
            if (job.running && this.#runner) this.#runner.stop();
            job.cancel();
            return true;
        }

        stopAll() {
            const active = this.#queue.active;
            if (active && this.#runner) this.#runner.stop();
            this.#queue.list.forEach((job) => {
                if (job.waiting || job.running) job.cancel();
            });
            this.publish();
        }

        async #execute(job) {
            try {
                const settings = await this.settings();
                await this.#done.load();
                this.#index = new DownloadIndex();
                if (settings.skipDone) {
                    this.#index = await new DownloadIndex().load();
                    await this.#done.prune(this.#index);
                }
                const context = this.#context(settings, job);
                this.#runner = this.#makeRunner(job, context);
                await this.#runner.run();
                if (job.running) job.finish();
            } catch (error) {
                job.fail(error.message);
            } finally {
                this.#runner = null;
                await this.#done.flush().catch(() => {});
                this.publish();
            }
        }

        #context(settings, job) {
            const bridge = new PageBridge();
            const sources = new PirateSearch([new Muzofond(), new Hitmotop()], {
                timeout: settings.sourceTimeout,
                onBlocked: (name, message) => {
                    job.error(`источник ${name}`, message);
                    this.publish();
                }
            });
            const downloader = new TrackDownloader({
                settings,
                bridge,
                job,
                statuses: this.#statuses,
                done: this.#done,
                index: this.#index,
                sources
            });
            return {
                bridge,
                settings,
                job,
                statuses: this.#statuses,
                done: this.#done,
                downloader
            };
        }

        #makeRunner(job, context) {
            if (job.kind === JobKind.ALBUM) return new AlbumRunner(context, job.target.albumId);
            if (job.kind === JobKind.ARTIST) return new ArtistRunner(context, job.target.artistId);
            if (job.kind === JobKind.LIKED) return new LikedRunner(context, job.depth);
            return new PlaylistRunner(context, job.target);
        }
    }

    class Diagnostics {
        static #SOURCES = ['muzofond', 'hitmotop'];
        #tab;

        constructor(tab) {
            this.#tab = tab;
        }

        get report() {
            return { lines: this.#lines };
        }

        #lines = [];

        async run() {
            if (!this.#tab) {
                this.#lines.push('нет вкладки');
                return this;
            }
            if (!await this.#page()) return this;
            await this.#account();
            await this.#downloadInfo();
            await this.#sources();
            return this;
        }

        async #page() {
            try {
                const pong = await browser.tabs.sendMessage(this.#tab.id, { type: MessageType.PING });
                this.#lines.push(`вкладка: ${pong && pong.url ? pong.url : 'нет ответа'}`);
                return true;
            } catch (error) {
                this.#lines.push(`вкладка: НЕТ СВЯЗИ (${error.message})`);
                return false;
            }
        }

        async #account() {
            try {
                const account = await browser.tabs.sendMessage(this.#tab.id, { type: MessageType.ACCOUNT });
                if (account && account.error) this.#lines.push(`account: ошибка ${account.error}`);
                else this.#lines.push(`account: ${account.login} (uid ${account.uid}, plus ${account.hasPlus})`);
            } catch (error) {
                this.#lines.push(`account: НЕТ СВЯЗИ (${error.message})`);
            }
        }

        async #downloadInfo() {
            try {
                const probe = await browser.tabs.sendMessage(this.#tab.id, { type: MessageType.PROBE_TRACK });
                if (probe && probe.error) this.#lines.push(`download-info: ошибка ${probe.error}`);
                else this.#lines.push(`download-info: ок (${probe.trackId}, ${probe.codec} ${probe.kbps})`);
            } catch (error) {
                this.#lines.push(`download-info: НЕТ СВЯЗИ (${error.message})`);
            }
        }

        async #sources() {
            const urls = ['https://muzofond.fm/', 'https://rus.hitmotop.com/'];
            for (let index = 0; index < urls.length; index += 1) {
                const label = Diagnostics.#SOURCES[index];
                try {
                    const response = await fetch(urls[index], { credentials: 'omit' });
                    this.#lines.push(`${label}: ${response.status}`);
                } catch (error) {
                    this.#lines.push(`${label}: ошибка ${error.message}`);
                }
            }
        }
    }

    class Background {
        #engine = new Engine();
        #routes = new Map();

        constructor() {
            this.#routes.set(MessageType.GET_STATE, async () => ({
                settings: (await this.#engine.settings()).plain,
                folder: await this.#engine.folderSnapshot(),
                ...this.#engine.snapshot()
            }));
            this.#routes.set(MessageType.GET_SNAPSHOT, async (request) => {
                const board = this.#engine.statuses.snapshot(request.version, this.#engine.done, request.probe);
                return {
                    ...this.#engine.snapshot(),
                    version: board.version,
                    statuses: board.statuses
                };
            });
            this.#routes.set(MessageType.GET_ACCOUNT, async () => {
                const tab = await TabLocator.activeTab();
                if (!tab) return { error: 'нет активной вкладки' };
                return browser.tabs.sendMessage(tab.id, { type: MessageType.ACCOUNT });
            });
            this.#routes.set(MessageType.START, async (request) => {
                const target = request.target;
                if (!target || !target.type) throw new Error('не понял, что скачивать');
                return { job: this.#engine.enqueue(target.type, target, 0, target.label || '') };
            });
            this.#routes.set(MessageType.START_RECURSIVE, async (request) => ({
                job: this.#engine.enqueue(
                    JobKind.LIKED,
                    { type: JobKind.LIKED, key: JobKind.LIKED },
                    Number(request.depth) === 2 ? 2 : 1,
                    'Мне нравится'
                )
            }));
            this.#routes.set(MessageType.CANCEL, async (request) => ({
                ok: this.#engine.cancel(request.id)
            }));
            this.#routes.set(MessageType.STOP, async () => {
                this.#engine.stopAll();
                return { ok: true };
            });
            this.#routes.set(MessageType.DIAGNOSE, async () => {
                const tab = await TabLocator.activeTab();
                const diagnostics = await new Diagnostics(tab).run();
                return { report: diagnostics.report };
            });
            this.#routes.set(MessageType.SET_SETTINGS, async (request) => ({
                settings: await this.#engine.patchSettings(request.settings)
            }));
            this.#routes.set(MessageType.RESET_DONE, async () => {
                await this.#engine.resetDone();
                return { ok: true };
            });
            this.#routes.set(MessageType.SAVE_FOLDER, async (request) => ({
                folder: await this.#engine.saveFolderSnapshot(request.files)
            }));
        }

        async run() {
            await this.#engine.init();
            browser.runtime.onMessage.addListener((request, sender, sendResponse) => {
                const route = this.#routes.get(request && request.type);
                if (!route) {
                    sendResponse({ error: `unknown message ${request && request.type}` });
                    return false;
                }
                route(request, sender)
                    .then((result) => sendResponse(result === undefined
                        ? { error: `пустой ответ на ${request.type}` }
                        : result))
                    .catch((error) => sendResponse({ error: error.message }));
                return true;
            });
            return this;
        }
    }

    new Background().run();
})();
