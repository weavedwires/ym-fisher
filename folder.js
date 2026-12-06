(function () {
    'use strict';

    const browser = globalThis.browser;
    const KEY = 'folderIndex';
    const AUDIO = /\.(mp3|flac)$/i;

    const picker = document.getElementById('picker');
    const pickButton = document.getElementById('pick');
    const resetButton = document.getElementById('reset');
    const closeButton = document.getElementById('close');
    const stats = document.getElementById('stats');

    async function baseFolder() {
        const stored = await browser.storage.local.get('settings');
        const folder = stored.settings && stored.settings.folder ? stored.settings.folder : 'YandexMusic';
        return String(folder).replace(/^[\\/]+|[\\/]+$/g, '');
    }

    function normalize(value) {
        return String(value || '').replace(/\\/g, '/');
    }

    function inside(path, base) {
        if (!base) return true;
        return path.startsWith(`${base}/`) || path.includes(`/${base}/`);
    }

    function stamp(moment) {
        const date = new Date(moment);
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        return `${day}.${month} ${hours}:${minutes}`;
    }

    function render(snapshot, extra) {
        const lines = [];
        if (extra) lines.push(extra);
        if (snapshot && snapshot.files && snapshot.files.length) {
            lines.push(`снимок: ${snapshot.files.length} файлов, база «${snapshot.base || 'любая'}», ${stamp(snapshot.at)}`);
            lines.push(snapshot.files.slice(0, 3).map((file) => `  ${file}`).join('\n'));
        } else {
            lines.push('снимок пуст — плагин сверяется с историей загрузок');
        }
        stats.textContent = lines.join('\n');
    }

    async function showSaved() {
        const stored = await browser.storage.local.get(KEY);
        render(stored[KEY] || null);
    }

    picker.addEventListener('change', async () => {
        const files = [...(picker.files || [])].map((file) => normalize(file.webkitRelativePath || file.name));
        const base = await baseFolder();
        const audio = files.filter((path) => AUDIO.test(path));
        const relevant = audio.filter((path) => inside(path, base));

        if (!files.length) {
            render(null, 'папка не выбрана или в ней нет файлов');
            return;
        }

        const snapshot = { at: Date.now(), base, files: relevant };
        await browser.storage.local.set({ [KEY]: snapshot });
        render(snapshot, `в выбранной папке файлов: ${files.length}, аудио: ${audio.length}, внутри «${base}»: ${relevant.length}`);
    });

    pickButton.addEventListener('click', () => picker.click());

    resetButton.addEventListener('click', async () => {
        await browser.storage.local.remove(KEY);
        render(null, 'снимок удалён');
    });

    closeButton.addEventListener('click', () => window.close());

    showSaved();
})();
