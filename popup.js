(function () {
    'use strict';

    const browser = globalThis.browser;
    const { MessageType, JobStatus, JobKind } = self.FisherUtil;

    class SettingsForm {
        static #FIELDS = ['folder', 'threshold', 'workers', 'sourceTimeout', 'preferLossless', 'skipDone', 'depth'];
        #elements = new Map();

        constructor() {
            SettingsForm.#FIELDS.forEach((key) => {
                const element = document.getElementById(key);
                if (element) this.#elements.set(key, element);
            });
            this.#elements.forEach((element) => {
                element.addEventListener('change', () => {
                    this.save().catch(() => {});
                });
            });
        }

        get depth() {
            return Number(this.#element('depth').value) === 2 ? 2 : 1;
        }

        read() {
            return {
                folder: this.#element('folder').value.trim() || 'YandexMusic',
                threshold: Number(this.#element('threshold').value),
                workers: Number(this.#element('workers').value),
                sourceTimeout: Number(this.#element('sourceTimeout').value),
                preferLossless: this.#element('preferLossless').checked,
                skipDone: this.#element('skipDone').checked,
                depth: this.depth
            };
        }

        fill(settings) {
            this.#elements.forEach((element, key) => {
                if (element.type === 'checkbox') element.checked = Boolean(settings[key]);
                else element.value = settings[key];
            });
        }

        async load() {
            const response = await browser.runtime.sendMessage({ type: MessageType.GET_STATE });
            if (response && response.settings) this.fill(response.settings);
        }

        async save() {
            return browser.runtime.sendMessage({ type: MessageType.SET_SETTINGS, settings: this.read() });
        }

        #element(key) {
            return this.#elements.get(key);
        }
    }

    class FolderIndex {
        static #KEY = 'folderIndex';
        static #AUDIO = /\.(mp3|flac)$/i;
        #form;
        #input = document.getElementById('folderPicker');
        #button = document.getElementById('pickFolder');
        #clear = document.getElementById('clearFolder');
        #info = document.getElementById('folderInfo');

        constructor(form) {
            this.#form = form;
            this.#button.addEventListener('click', () => this.#input.click());
            this.#clear.addEventListener('click', () => this.#reset());
            this.#input.addEventListener('change', () => this.#save());
        }

        async load() {
            const stored = await browser.storage.local.get(FolderIndex.#KEY);
            this.#render(stored[FolderIndex.#KEY] || null);
        }

        #base() {
            return String(this.#form.read().folder || '').replace(/^[\\/]+|[\\/]+$/g, '');
        }

        #relevant(path) {
            if (!FolderIndex.#AUDIO.test(path)) return false;
            const base = this.#base();
            if (!base) return true;
            return path.startsWith(`${base}/`) || path.includes(`/${base}/`);
        }

        async #save() {
            const files = [...(this.#input.files || [])]
                .map((file) => String(file.webkitRelativePath || file.name).replace(/\\/g, '/'))
                .filter((path) => this.#relevant(path));
            const snapshot = { at: Date.now(), base: this.#base(), files };
            await browser.storage.local.set({ [FolderIndex.#KEY]: snapshot });
            this.#render(snapshot);
        }

        async #reset() {
            await browser.storage.local.remove(FolderIndex.#KEY);
            this.#render(null);
        }

        #render(snapshot) {
            if (!snapshot || !snapshot.files.length) {
                this.#info.textContent = 'папка не указана — сверяюсь с историей загрузок';
                return;
            }
            const at = new Date(snapshot.at);
            const stamp = `${String(at.getDate()).padStart(2, '0')}.${String(at.getMonth() + 1).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
            this.#info.textContent = `снимок папки: ${snapshot.files.length} файлов, ${stamp}`;
        }
    }

    class JobsView {
        static #NOTICE_LIFETIME = 6000;
        #list = document.getElementById('progress');
        #start = document.getElementById('recursive');
        #stop = document.getElementById('stop');
        #noticeUntil = 0;

        static #kindName(job) {
            if (job.kind === JobKind.ARTIST) return 'Артист';
            if (job.kind === JobKind.ALBUM) return 'Альбом';
            if (job.kind === JobKind.LIKED) return 'Мне нравится';
            return 'Плейлист';
        }

        static #statusText(job) {
            const stats = job.stats || {};
            const progress = job.progress || {};
            const done = stats.done || 0;
            const total = stats.total || 0;
            if (job.status === JobStatus.WAITING) return 'в очереди';
            if (job.status === JobStatus.DONE) return `готово ${done}${total ? `/${total}` : ''}`;
            if (job.status === JobStatus.STOPPED) return 'остановлено';
            if (job.status === JobStatus.FAILED) {
                const first = job.errors && job.errors.length ? job.errors[job.errors.length - 1] : null;
                return first ? `ошибка: ${first.error}` : 'ошибка';
            }
            if (progress.phase === 'liked') return 'читаю «Мне нравится»…';
            if (progress.phase === 'artist') return 'собираю альбомы артиста…';
            if (progress.phase === 'albums') return `собираю альбомы: ${progress.albumTotal || 0} · готово ${done}`;
            if (progress.phase === 'download' && progress.albumTotal) {
                return `качается · альбом ${progress.albumIndex || 0}/${progress.albumTotal} · трек ${progress.trackIndex || 0}/${progress.trackTotal || 0} · готово ${done}`;
            }
            return `качается · готово ${done}${total ? `/${total}` : ''}`;
        }

        notice(text) {
            this.#noticeUntil = Date.now() + JobsView.#NOTICE_LIFETIME;
            this.#list.textContent = text;
        }

        async refresh() {
            if (Date.now() < this.#noticeUntil) return;
            try {
                const snapshot = await browser.runtime.sendMessage({
                    type: MessageType.GET_SNAPSHOT,
                    probe: true
                });
                this.render(snapshot || {});
            } catch (error) {
                this.#list.textContent = `состояние недоступно: ${error.message}`;
            }
        }

        render(snapshot) {
            const jobs = snapshot.jobs || [];
            this.#list.textContent = '';

            if (!jobs.length) {
                this.#list.textContent = 'очередь пуста';
            }

            jobs.forEach((job) => {
                const row = document.createElement('div');
                row.className = 'job';

                if (job.status === JobStatus.WAITING || job.status === JobStatus.RUNNING) {
                    const cancel = document.createElement('button');
                    cancel.className = 'job-cancel';
                    cancel.type = 'button';
                    cancel.textContent = '×';
                    cancel.title = 'убрать из очереди';
                    cancel.addEventListener('click', async () => {
                        await browser.runtime.sendMessage({ type: MessageType.CANCEL, id: job.id });
                        await this.refresh();
                    });
                    row.appendChild(cancel);
                }

                const text = document.createElement('span');
                const name = job.label ? ` «${job.label}»` : '';
                text.textContent = `${JobsView.#kindName(job)}${name} — ${JobsView.#statusText(job)}`;
                row.appendChild(text);
                this.#list.appendChild(row);
            });

            const busy = jobs.some((job) => job.status === JobStatus.WAITING || job.status === JobStatus.RUNNING);
            const likedQueued = jobs.some((job) => job.kind === JobKind.LIKED
                && (job.status === JobStatus.WAITING || job.status === JobStatus.RUNNING));
            this.#start.disabled = likedQueued;
            this.#stop.disabled = !busy;
        }
    }

    class Diagnostics {
        #report;

        constructor(report) {
            this.#report = report;
        }

        async run() {
            const lines = [`сборка ${browser.runtime.getManifest().version}`];
            this.#report.textContent = 'Проверяю…';
            const tab = await this.#tab(lines);
            if (tab) {
                await this.#page(tab, lines);
                await this.#account(tab, lines);
                await this.#downloadInfo(tab, lines);
            }
            await this.#background(lines);
            this.#report.textContent = lines.join('\n');
        }

        async #tab(lines) {
            try {
                const tabs = (await browser.tabs.query({ active: true, currentWindow: true })) || [];
                const tab = tabs[0] || null;
                lines.push(`вкладка: ${tab ? tab.url : 'нет активной'}`);
                return tab;
            } catch (error) {
                lines.push(`вкладка: ОШИБКА ${error.message}`);
                return null;
            }
        }

        async #page(tab, lines) {
            try {
                const pong = await browser.tabs.sendMessage(tab.id, { type: MessageType.PING });
                lines.push(`контент: ${pong && pong.url ? 'на связи' : 'молчит'}`);
            } catch (error) {
                lines.push(`контент: ОШИБКА ${error.message}`);
            }
        }

        async #account(tab, lines) {
            try {
                const account = await browser.tabs.sendMessage(tab.id, { type: MessageType.ACCOUNT });
                lines.push(account && account.login
                    ? `account: ${account.login} (uid ${account.uid}, plus ${account.hasPlus})`
                    : `account: ОШИБКА ${(account && account.error) || 'пусто'}`);
            } catch (error) {
                lines.push(`account: ОШИБКА ${error.message}`);
            }
        }

        async #downloadInfo(tab, lines) {
            try {
                const probe = await browser.tabs.sendMessage(tab.id, { type: MessageType.PROBE_TRACK });
                lines.push(probe && probe.codec
                    ? `download-info: ок (${probe.trackId}, ${probe.codec} ${probe.kbps})`
                    : `download-info: ОШИБКА ${(probe && probe.error) || 'пусто'}`);
            } catch (error) {
                lines.push(`download-info: ОШИБКА ${error.message}`);
            }
        }

        async #background(lines) {
            try {
                const response = await browser.runtime.sendMessage({ type: MessageType.DIAGNOSE });
                const report = response && response.report;
                lines.push(`фон: ${report ? report.lines.join(' | ') : JSON.stringify(response)}`);
            } catch (error) {
                lines.push(`фон: ОШИБКА ${error.message}`);
            }
        }
    }

    class Popup {
        #form = new SettingsForm();
        #jobs = new JobsView();
        #folders = new FolderIndex(this.#form);
        #report = document.getElementById('report');
        #diagnostics = new Diagnostics(this.#report);

        constructor() {
            document.getElementById('recursive').addEventListener('click', () => this.#startRecursive());
            document.getElementById('stop').addEventListener('click', () => this.#stop());
            document.getElementById('diagnose').addEventListener('click', () => this.#diagnose());
        }

        async init() {
            try {
                await this.#form.load();
            } catch (error) {
                this.#report.textContent = `настройки недоступны: ${error.message}`;
            }
            await this.#folders.load();
            await this.#jobs.refresh();
            setInterval(() => this.#jobs.refresh(), 1000);
        }

        async #startRecursive() {
            this.#report.textContent = '';
            this.#jobs.notice('добавляю в очередь…');
            try {
                const response = await browser.runtime.sendMessage({
                    type: MessageType.START_RECURSIVE,
                    depth: this.#form.depth
                });
                if (response && response.error) throw new Error(response.error);
                await this.#jobs.refresh();
            } catch (error) {
                this.#jobs.notice(`не удалось добавить: ${error.message}`);
            }
        }

        async #stop() {
            try {
                await browser.runtime.sendMessage({ type: MessageType.STOP });
                this.#jobs.notice('очередь остановлена');
            } catch (error) {
                this.#jobs.notice(`не удалось остановить: ${error.message}`);
            }
        }

        async #diagnose() {
            await this.#diagnostics.run();
        }
    }

    new Popup().init();
})();
