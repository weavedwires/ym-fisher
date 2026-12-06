(function () {
    'use strict';

    const browser = globalThis.browser;
    const { MessageType, TargetType, TrackStatus, JobStatus } = self.FisherUtil;
    const { YandexApi, DownloadItem } = self.FisherYm;

    class Badge {
        static #CLASS = 'ymf2-badge';
        static #STYLE = [
            'display:inline-flex',
            'align-items:center',
            'justify-content:center',
            'width:16px',
            'height:16px',
            'flex:0 0 auto',
            'vertical-align:middle'
        ].join(';');
        static #ICONS = {
            [TrackStatus.WAITING]: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2h12M6 22h12M8 2c0 4 8 6 8 10s-8 6-8 10M16 2c0 4-8 6-8 10s8 6 8 10"/></svg>',
            [TrackStatus.WORKING]: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2h12M6 22h12M8 2c0 4 8 6 8 10s-8 6-8 10M16 2c0 4-8 6-8 10s8 6 8 10"/></svg>',
            [TrackStatus.DONE]: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M4 12.5l5 5L20 6.5"/></svg>',
            [TrackStatus.FAILED]: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 6l12 12M18 6L6 18"/></svg>'
        };
        static #COLORS = {
            [TrackStatus.WAITING]: '#8a8a8a',
            [TrackStatus.WORKING]: '#ffcc00',
            [TrackStatus.DONE]: '#4cd964',
            [TrackStatus.FAILED]: '#ff4d4f'
        };
        static #TITLES = {
            [TrackStatus.WAITING]: 'в очереди',
            [TrackStatus.WORKING]: 'качается',
            [TrackStatus.DONE]: 'скачано',
            [TrackStatus.FAILED]: 'не удалось ни с пиратки, ни с Яндекс.Музыки'
        };

        #element;
        #status = null;

        constructor() {
            this.#element = document.createElement('span');
            this.#element.className = Badge.#CLASS;
            this.#element.style.cssText = Badge.#STYLE;
        }

        get mounted() {
            return this.#element.isConnected;
        }

        mount(row) {
            const like = row.likeButton;
            if (like && like.parentElement) {
                this.#element.style.marginRight = '4px';
                like.parentElement.insertBefore(this.#element, like);
                return this;
            }
            const slot = row.metaSlot;
            if (slot) {
                this.#element.style.marginRight = '6px';
                slot.insertBefore(this.#element, slot.firstChild);
                return this;
            }
            row.container.insertBefore(this.#element, row.container.firstChild);
            return this;
        }

        unmount() {
            this.#element.remove();
            this.#status = null;
        }

        render(status) {
            if (status === this.#status) return;
            this.#status = status;
            this.#element.dataset.status = status;
            this.#element.innerHTML = Badge.#ICONS[status] || Badge.#ICONS[TrackStatus.WAITING];
            this.#element.style.color = Badge.#COLORS[status] || Badge.#COLORS[TrackStatus.WAITING];
            this.#element.title = Badge.#TITLES[status] || status;
        }
    }

    class TrackRow {
        static #LINK = 'a[href*="/track/"]';
        #anchor;

        constructor(anchor) {
            this.#anchor = anchor;
        }

        static all() {
            return [...document.querySelectorAll(TrackRow.#LINK)].map((anchor) => new TrackRow(anchor));
        }

        static firstId() {
            const anchor = document.querySelector(TrackRow.#LINK);
            return anchor ? TrackRow.#idOf(anchor) : null;
        }

        static #idOf(anchor) {
            const match = (anchor.getAttribute('href') || '').match(/\/track\/(\d+)/);
            return match ? match[1] : null;
        }

        get id() {
            return TrackRow.#idOf(this.#anchor);
        }

        get container() {
            let element = this.#anchor;
            for (let depth = 0; depth < 9 && element; depth += 1) {
                const className = (element.className || '').toString();
                if (element.tagName === 'LI' || /CommonTrack_root|Track_root|TracksList_row/.test(className)) {
                    return element;
                }
                element = element.parentElement;
            }
            return this.#anchor.parentElement ? this.#anchor.parentElement.parentElement : null;
        }

        get metaSlot() {
            const container = this.container;
            if (!container) return null;
            return container.querySelector('[class*="Meta_titleContainer"]')
                || container.querySelector('[class*="Meta_metaContainer"]')
                || container.querySelector('[class*="Meta_root"]');
        }

        get likeButton() {
            const container = this.container;
            if (!container) return null;
            return container.querySelector('button[aria-label*="Like" i], button[aria-label*="Нравится" i], button[aria-label*="лайк" i]');
        }
    }

    class BadgeLayer {
        #statuses = new Map();
        #badges = new WeakMap();

        replace(statuses) {
            this.#statuses = new Map(Object.entries(statuses || {}));
            this.scan();
        }

        set(id, status) {
            const key = String(id);
            if (status) this.#statuses.set(key, status);
            else this.#statuses.delete(key);
            this.#renderId(key);
        }

        scan() {
            TrackRow.all().forEach((row) => {
                const id = row.id;
                if (id) this.#render(row, id);
            });
        }

        #renderId(id) {
            TrackRow.all()
                .filter((row) => row.id === id)
                .forEach((row) => this.#render(row, id));
        }

        #render(row, id) {
            const container = row.container;
            if (!container) return;
            const status = this.#statuses.get(id);
            const existing = this.#badges.get(container);
            if (!status) {
                if (existing) {
                    existing.unmount();
                    this.#badges.delete(container);
                }
                return;
            }
            const badge = existing && existing.mounted ? existing : new Badge();
            if (badge !== existing) {
                this.#badges.set(container, badge);
                badge.mount(row);
            }
            badge.render(status);
        }
    }

    class PageTarget {
        static #BY_KIND = /^\/users\/([^/]+)\/playlists\/(\d+)/;
        static #BY_UUID = /^\/playlists\/([A-Za-z0-9._-]{8,})/;
        static #ALBUM = /^\/album\/(\d+)/;
        static #ARTIST = /^\/artist\/(\d+)/;

        static parse(pathname) {
            const byKind = pathname.match(PageTarget.#BY_KIND);
            if (byKind) {
                const owner = decodeURIComponent(byKind[1]);
                const kind = Number(byKind[2]);
                return {
                    type: TargetType.PLAYLIST,
                    key: `playlist:${owner.toLowerCase()}:${kind}`,
                    ownerLogin: owner,
                    kind
                };
            }
            const byUuid = pathname.match(PageTarget.#BY_UUID);
            if (byUuid) {
                return { type: TargetType.PLAYLIST, key: `playlist:${byUuid[1]}`, uuid: byUuid[1] };
            }
            const album = pathname.match(PageTarget.#ALBUM);
            if (album) {
                return { type: TargetType.ALBUM, key: `album:${album[1]}`, albumId: album[1] };
            }
            const artist = pathname.match(PageTarget.#ARTIST);
            if (artist) {
                return { type: TargetType.ARTIST, key: `artist:${artist[1]}`, artistId: artist[1] };
            }
            return null;
        }

        static labelOf(target) {
            if (target.type === TargetType.ALBUM) return 'Скачать альбом';
            if (target.type === TargetType.ARTIST) return 'Скачать артиста';
            return 'Скачать';
        }

        static hintOf(target) {
            if (target.type === TargetType.ALBUM) return 'Скачать этот альбом';
            if (target.type === TargetType.ARTIST) return 'Скачать все альбомы артиста';
            return 'Скачать этот плейлист';
        }
    }

    class PageLabel {
        static read() {
            const raw = String(document.title || '');
            const head = raw.split(/\s+[—–|·:]\s+/)[0].trim();
            if (!head || /^Яндекс\s*Музык/i.test(head)) return '';
            return head.slice(0, 80);
        }
    }

    class ArtistRef {
        static #ID = /^\d+$/;
        static #URL = /\/artist\/(\d+)/;

        static parse(value) {
            const text = String(value || '').trim();
            if (!text) return null;
            if (ArtistRef.#ID.test(text)) return text;
            const match = text.match(ArtistRef.#URL);
            return match ? match[1] : null;
        }
    }

    class ErrorToast {
        static #ID = 'ymf2-error';
        static #LIFETIME = 12000;
        static #STYLE = [
            'position:fixed',
            'right:24px',
            'bottom:24px',
            'z-index:2147483000',
            'max-width:420px',
            'padding:12px 14px',
            'border-radius:10px',
            'background:#2b1b1b',
            'color:#ffb3b3',
            'border:1px solid #6b2b2b',
            'font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
            'box-shadow:0 8px 24px rgba(0,0,0,.4)'
        ].join(';');

        static show(text) {
            const previous = document.getElementById(ErrorToast.#ID);
            if (previous) previous.remove();
            const box = document.createElement('div');
            box.id = ErrorToast.#ID;
            box.textContent = `Не удалось начать загрузку: ${text}`;
            box.style.cssText = ErrorToast.#STYLE;
            document.body.appendChild(box);
            setTimeout(() => box.remove(), ErrorToast.#LIFETIME);
        }
    }

    class SnapshotClient {
        #version = null;

        async load() {
            const snapshot = await browser.runtime.sendMessage({
                type: MessageType.GET_SNAPSHOT,
                version: this.#version
            });
            if (!snapshot || !snapshot.jobs) return null;
            this.#version = snapshot.version;
            return snapshot;
        }
    }

    class DownloadButton {
        static ID = 'ymf2-button';
        #element;
        #onStart;
        #title;
        #hint;
        #snapshot = null;
        #targetKey = null;
        #starting = false;

        constructor(title, hint, onStart) {
            this.#title = title;
            this.#hint = hint;
            this.#onStart = onStart;
            this.#element = document.createElement('button');
            this.#element.id = DownloadButton.ID;
            this.#element.type = 'button';
            this.#element.textContent = title;
            this.#element.style.marginLeft = '8px';
            this.#element.style.flex = '0 0 auto';
            this.#element.addEventListener('click', () => this.#start());
        }

        get element() {
            return this.#element;
        }

        get mounted() {
            return this.#element.isConnected;
        }

        adopt(neighbour) {
            if (neighbour && neighbour.className) this.#element.className = neighbour.className;
            return this;
        }

        update(snapshot, targetKey) {
            if (snapshot) this.#snapshot = snapshot;
            if (targetKey !== undefined) this.#targetKey = targetKey;
            if (this.job && this.job.status !== JobStatus.WAITING) this.#starting = false;
            this.#render();
            return this;
        }

        get job() {
            const jobs = (this.#snapshot && this.#snapshot.jobs) || [];
            if (!this.#targetKey) return null;
            return jobs.find((item) => item.target && item.target.key === this.#targetKey) || null;
        }

        async #start() {
            this.#starting = true;
            this.#render();
            try {
                await this.#onStart();
            } catch (error) {
                this.#starting = false;
                this.#element.disabled = false;
                this.#element.textContent = 'Ошибка';
                this.#element.title = error.message;
                console.error('ymf2:', error);
                ErrorToast.show(error.message);
                setTimeout(() => this.#render(), 8000);
            }
        }

        #label() {
            const job = this.job;
            if (this.#starting && !job) return { text: 'В очередь…', disabled: true };
            if (!job) return { text: this.#title, disabled: false };
            const stats = job.stats || {};
            const done = stats.done || 0;
            const total = stats.total || 0;
            if (job.status === JobStatus.WAITING) return { text: 'В очереди', disabled: true };
            if (job.status === JobStatus.RUNNING) return { text: `Скачивается · ${done}/${total}`, disabled: true };
            if (job.status === JobStatus.DONE) return { text: `Готово ${done}/${total} · ещё раз`, disabled: false };
            if (job.status === JobStatus.STOPPED) return { text: 'Остановлено · ещё раз', disabled: false };
            return { text: 'Ошибка · ещё раз', disabled: false };
        }

        #render() {
            const label = this.#label();
            this.#element.textContent = label.text;
            this.#element.disabled = label.disabled;
            this.#element.style.opacity = label.disabled ? '0.65' : '1';
            this.#element.style.cursor = label.disabled ? 'default' : 'pointer';
            const job = this.job;
            const stats = job && job.stats;
            if (stats && stats.done) {
                this.#element.title = `пиратка: ${stats.fromPirate} · Яндекс: ${stats.fromYandex} · ошибок: ${stats.failed}`;
                return;
            }
            const waiting = (this.#snapshot && this.#snapshot.waiting) || 0;
            this.#element.title = waiting > 1 ? `${this.#hint} (в очереди ещё ${waiting - 1})` : this.#hint;
        }
    }

    class FolderPrompt {
        #input;
        #pending = null;
        #resolve = null;

        constructor() {
            this.#input = document.createElement('input');
            this.#input.type = 'file';
            this.#input.webkitdirectory = true;
            this.#input.multiple = true;
            this.#input.style.display = 'none';
            this.#input.addEventListener('change', () => this.#settle(FolderPrompt.#paths(this.#input)));
            document.body.appendChild(this.#input);
            window.addEventListener('focus', () => {
                if (!this.#pending) return;
                setTimeout(() => this.#settle(null), 700);
            });
        }

        static #paths(input) {
            return [...(input.files || [])].map((file) => String(file.webkitRelativePath || file.name));
        }

        get pending() {
            return Boolean(this.#pending);
        }

        ask() {
            if (this.#pending) return this.#pending;
            this.#pending = new Promise((resolve) => {
                this.#resolve = resolve;
                this.#input.value = '';
                this.#input.click();
            });
            return this.#pending;
        }

        #settle(files) {
            if (!this.#resolve) return;
            const resolve = this.#resolve;
            this.#resolve = null;
            this.#pending = null;
            resolve(files);
        }
    }

    class MessageService {
        #api = YandexApi.shared();
        #page;
        #routes = new Map();

        constructor(page) {
            this.#page = page;
            this.#routes.set(MessageType.PING, () => ({ url: location.href }));
            this.#routes.set(MessageType.COLLECT_PLAYLIST, (message) => this.#playlist(message.target));
            this.#routes.set(MessageType.COLLECT_LIKED, () => this.#liked());
            this.#routes.set(MessageType.COLLECT_ARTIST, (message) => this.#artist(message.ref));
            this.#routes.set(MessageType.ARTIST_ALBUMS, (message) => this.#artistAlbums(message.artistId));
            this.#routes.set(MessageType.ALBUM_TRACKS, (message) => this.#albumTracks(message.albumId));
            this.#routes.set(MessageType.ACCOUNT, () => this.#account());
            this.#routes.set(MessageType.DOWNLOAD_INFO, (message) => this.#downloadInfo(message));
            this.#routes.set(MessageType.PROBE_TRACK, () => this.#probe());
            this.#routes.set(MessageType.STATE, (message) => this.#page.applySnapshot(message.snapshot));
            this.#routes.set(MessageType.STATUS, (message) => this.#page.setStatus(message.id, message.status));
            this.#routes.set(MessageType.STATUSES, (message) => this.#page.replaceStatuses(message.statuses));
        }

        listen() {
            browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
                const route = message && this.#routes.get(message.type);
                if (!route) return;
                Promise.resolve()
                    .then(() => route(message, sender))
                    .then((result) => sendResponse(result === undefined ? {} : result))
                    .catch((error) => sendResponse({ error: error.message }));
                return true;
            });
            return this;
        }

        async #playlist(target) {
            const account = await this.#api.account();
            const playlist = target.uuid
                ? await this.#api.playlistByUuid(target.uuid)
                : await this.#playlistByKind(account, target);
            return playlist.plain;
        }

        async #playlistByKind(account, target) {
            const uids = [];
            if (account.uid) uids.push(account.uid);
            if (target.uid && !uids.includes(target.uid)) uids.push(target.uid);
            let lastError = null;
            for (const uid of uids) {
                try {
                    return await this.#api.playlistByKind(uid, target.kind);
                } catch (error) {
                    lastError = error;
                }
            }
            throw lastError || new Error('плейлист не найден');
        }

        async #liked() {
            const playlist = await this.#api.likedPlaylist();
            return {
                title: playlist.title,
                trackCount: playlist.trackCount,
                albums: playlist.albums.map((album) => album.plain)
            };
        }

        async #artistAlbums(artistId) {
            const found = await this.#api.artistAlbums(artistId);
            return {
                albums: found.albums.map((album) => album.plain),
                total: found.total
            };
        }

        async #albumTracks(albumId) {
            const content = await this.#api.albumTracks(albumId);
            return {
                album: content.album.plain,
                tracks: content.tracks.map((track) => track.plain)
            };
        }

        async #artist(ref) {
            const artistId = ArtistRef.parse(ref) || ArtistRef.parse(location.pathname);
            if (!artistId) throw new Error('открой страницу артиста или укажи ссылку/id');
            return (await this.#api.artist(artistId)).plain;
        }

        async #account() {
            return (await this.#api.account()).plain;
        }

        async #downloadInfo(message) {
            const items = await this.#api.downloadItems(message.trackId, message.preferLossless);
            return {
                chosen: DownloadItem.pick(items, message.preferLossless).plain,
                count: items.length
            };
        }

        async #probe() {
            const trackId = TrackRow.firstId();
            if (!trackId) throw new Error('на странице нет треков');
            const items = await this.#api.downloadItems(trackId, false);
            const chosen = DownloadItem.pick(items, false);
            return { trackId, codec: chosen.codec, kbps: chosen.bitrate };
        }
    }

    class PageController {
        #layer = new BadgeLayer();
        #client = new SnapshotClient();
        #button = null;
        #buttonType = null;
        #buttonKey = null;
        #board = null;
        #folder = new FolderPrompt();
        #needFolder = false;
        #scanTimer = null;

        start() {
            new MutationObserver(() => this.#scheduleScan())
                .observe(document.documentElement, { childList: true, subtree: true });
            setInterval(() => this.#scheduleScan(), 1500);
            setInterval(() => this.poll(), 1500);
            const boot = () => {
                this.scan();
                this.loadFolderState();
                this.poll();
            };
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
            else boot();
            return this;
        }

        applySnapshot(snapshot) {
            if (!snapshot) return;
            this.#board = snapshot;
            if (this.#button) this.#button.update(snapshot, this.#buttonKey);
        }

        setStatus(id, status) {
            this.#layer.set(id, status);
        }

        replaceStatuses(statuses) {
            this.#layer.replace(statuses);
        }

        scan() {
            this.#layer.scan();
            this.#ensureButton();
        }

        async poll() {
            try {
                const snapshot = await this.#client.load();
                if (!snapshot) return;
                if (snapshot.statuses) this.replaceStatuses(snapshot.statuses);
                this.applySnapshot(snapshot);
                this.scan();
            } catch (error) {
                console.warn('ymf2 snapshot:', error.message);
            }
        }

        #scheduleScan() {
            if (this.#scanTimer) return;
            this.#scanTimer = setTimeout(() => {
                this.#scanTimer = null;
                this.scan();
            }, 200);
        }

        #ensureButton() {
            const target = PageTarget.parse(location.pathname);
            const controls = target
                ? (document.querySelector('[class*="PageHeaderPlaylist_mainControls"]')
                    || document.querySelector('[class*="PageHeaderBase_controls"]')
                    || document.querySelector('[class*="PageHeaderPlaylist_controls"]'))
                : null;

            if (!controls) {
                this.#dropButton();
                return;
            }

            const own = this.#button && this.#button.mounted ? this.#button.element : null;
            document.querySelectorAll(`#${DownloadButton.ID}`).forEach((node) => {
                if (node !== own) node.remove();
            });

            if (this.#button && this.#button.mounted && this.#buttonKey === target.key) {
                this.#button.update(this.#board, target.key);
                return;
            }
            this.#dropButton();

            const button = new DownloadButton(PageTarget.labelOf(target), PageTarget.hintOf(target), () => this.#start());
            const neighbour = [...controls.querySelectorAll('button')]
                .find((item) => /Listen|Слушать/i.test(item.textContent || ''))
                || controls.querySelector('button');
            button.adopt(neighbour);
            const menu = controls.querySelector('[class*="menuControl"]');
            if (menu && menu.parentElement === controls) controls.insertBefore(button.element, menu);
            else controls.appendChild(button.element);
            this.#button = button;
            this.#buttonType = target.type;
            this.#buttonKey = target.key;
            button.update(this.#board, target.key);
        }

        #dropButton() {
            if (this.#button) {
                this.#button.element.remove();
                this.#button = null;
            }
            this.#buttonType = null;
            this.#buttonKey = null;
        }

        async loadFolderState() {
            try {
                const state = await browser.runtime.sendMessage({ type: MessageType.GET_STATE });
                const settings = (state && state.settings) || {};
                const files = state && state.folder ? state.folder.files : 0;
                this.#needFolder = settings.skipDone !== false && !files;
            } catch (error) {
                this.#needFolder = false;
            }
        }

        async #askFolder() {
            const files = await this.#folder.ask();
            if (!files || !files.length) return;
            try {
                await browser.runtime.sendMessage({ type: MessageType.SAVE_FOLDER, files });
                this.#needFolder = false;
            } catch (error) {
                console.warn('ymf2 folder:', error.message);
            }
        }

        async #start() {
            const target = PageTarget.parse(location.pathname);
            if (!target) throw new Error('не понял, что скачивать на этой странице');
            target.label = PageLabel.read();

            if (this.#needFolder) await this.#askFolder();

            const response = await browser.runtime.sendMessage({ type: MessageType.START, target });
            if (response && response.error) throw new Error(response.error);
            await this.poll();
        }
    }

    const page = new PageController();
    new MessageService(page).listen();
    page.start();
})();
