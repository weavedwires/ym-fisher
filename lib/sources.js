(function (root) {
    'use strict';

    const { MatchScore } = root.FisherUtil;

    class Source {
        static MUZOFOND = 'muzofond';
        static HITMOTOP = 'hitmotop';
    }

    class Candidate {
        #fields;

        constructor({ source, artist, title, duration, url }) {
            this.#fields = { source, artist, title, duration: Number(duration) || 0, url };
        }

        get source() {
            return this.#fields.source;
        }

        get artist() {
            return this.#fields.artist;
        }

        get title() {
            return this.#fields.title;
        }

        get duration() {
            return this.#fields.duration;
        }

        get url() {
            return this.#fields.url;
        }

        get signature() {
            return `${this.#fields.artist} - ${this.#fields.title}`;
        }
    }

    class HttpPage {
        static TIMEOUT = 2000;
        static #HEADERS = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:115.0) Gecko/20100101 Firefox/115.0',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'ru-RU,ru;q=0.9'
        };

        static async load(url, label, timeout) {
            const limit = Number(timeout) || HttpPage.TIMEOUT;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), limit);
            try {
                const response = await fetch(url, {
                    headers: HttpPage.#HEADERS,
                    credentials: 'omit',
                    redirect: 'follow',
                    signal: controller.signal
                });
                if (!response.ok) throw new Error(`${label} ${response.status}`);
                return new HtmlDocument(await response.text());
            } catch (error) {
                if (error.name === 'AbortError') {
                    const expired = new Error(`${label}: нет ответа за ${limit} мс`);
                    expired.timeout = true;
                    throw expired;
                }
                throw error;
            } finally {
                clearTimeout(timer);
            }
        }
    }

    class HtmlDocument {
        #document;

        constructor(html) {
            this.#document = new DOMParser().parseFromString(html, 'text/html');
        }

        all(selector) {
            return [...this.#document.querySelectorAll(selector)];
        }
    }

    class MusicSource {
        get name() {
            throw new Error('источник не назван');
        }

        searchUrl() {
            throw new Error('адрес поиска не задан');
        }

        candidates() {
            throw new Error('разбор выдачи не задан');
        }

        async search(query, timeout) {
            const page = await HttpPage.load(this.searchUrl(query), this.name, timeout);
            return this.candidates(page);
        }
    }

    class Muzofond extends MusicSource {
        get name() {
            return Source.MUZOFOND;
        }

        searchUrl(query) {
            return `https://muzofond.fm/search/${encodeURIComponent(query)}/`;
        }

        candidates(page) {
            const found = [];
            page.all('li.item').forEach((item) => {
                const play = item.querySelector('.play');
                const url = play && play.getAttribute('data-url');
                if (!url) return;
                const artist = item.querySelector('.artist');
                const title = item.querySelector('.track');
                found.push(new Candidate({
                    source: this.name,
                    artist: artist ? artist.textContent.trim() : '',
                    title: title ? title.textContent.trim() : '',
                    duration: Number(item.getAttribute('data-duration') || 0),
                    url
                }));
            });
            return found;
        }
    }

    class Hitmotop extends MusicSource {
        get name() {
            return Source.HITMOTOP;
        }

        searchUrl(query) {
            return `https://rus.hitmotop.com/search?q=${encodeURIComponent(query)}`;
        }

        candidates(page) {
            const found = [];
            page.all('li.tracks__item, [data-musmeta]').forEach((item) => {
                const meta = Hitmotop.#metaOf(item);
                const url = meta.url || Hitmotop.#downloadLink(item);
                if (!url) return;
                found.push(new Candidate({
                    source: this.name,
                    artist: meta.artist,
                    title: meta.title,
                    duration: Hitmotop.#durationOf(item),
                    url: url.startsWith('http') ? url : `https://rus.hitmotop.com${url}`
                }));
            });
            return found;
        }

        static #metaOf(item) {
            const raw = item.getAttribute('data-musmeta');
            if (!raw) return {};
            try {
                return JSON.parse(raw.replace(/&quot;/g, '"')) || {};
            } catch (error) {
                return {};
            }
        }

        static #downloadLink(item) {
            const link = item.querySelector('.track__download-btn');
            return link ? link.getAttribute('href') || '' : '';
        }

        static #durationOf(item) {
            const fulltime = item.querySelector('.track__fulltime');
            if (!fulltime) return 0;
            const parts = fulltime.textContent.trim().split(':').map(Number);
            return parts.length === 2 && parts.every((part) => !Number.isNaN(part))
                ? parts[0] * 60 + parts[1]
                : 0;
        }
    }

    class Match {
        #candidate;
        #score;

        constructor(candidate, score) {
            this.#candidate = candidate;
            this.#score = score;
        }

        get candidate() {
            return this.#candidate;
        }

        get score() {
            return this.#score;
        }

        get summary() {
            return {
                source: this.#candidate.source,
                score: Number(this.#score.total.toFixed(2)),
                title: this.#candidate.signature
            };
        }
    }

    class PirateSearch {
        static #FAILURES_BEFORE_OFF = 2;
        #sources;
        #blocked = new Set();
        #failures = new Map();
        #onBlocked;
        #timeout;

        constructor(sources, options = {}) {
            this.#sources = sources;
            this.#onBlocked = options.onBlocked || null;
            this.#timeout = Number(options.timeout) || HttpPage.TIMEOUT;
        }

        async candidates(query) {
            const active = this.#sources.filter((source) => !this.#blocked.has(source.name));
            if (!active.length) return [];
            const found = await Promise.all(active.map((source) => this.#search(source, query)));
            return found.flat();
        }

        async #search(source, query) {
            try {
                const found = await source.search(query, this.#timeout);
                this.#failures.set(source.name, 0);
                return found;
            } catch (error) {
                const failures = (this.#failures.get(source.name) || 0) + 1;
                this.#failures.set(source.name, failures);
                console.warn(error.message);
                if (error.timeout || failures >= PirateSearch.#FAILURES_BEFORE_OFF) {
                    this.#blocked.add(source.name);
                    if (this.#onBlocked) this.#onBlocked(source.name, error.message);
                }
                return [];
            }
        }

        async best(track, threshold) {
            const query = `${track.artist} ${track.title}`.trim();
            let winner = null;
            for (const candidate of await this.candidates(query)) {
                const score = MatchScore.between(track, candidate);
                if (score.durationMismatch) continue;
                if (!winner || score.total > winner.score.total) winner = new Match(candidate, score);
            }
            return winner && winner.score.total >= threshold ? winner : null;
        }
    }

    root.FisherSources = { Source, Candidate, Muzofond, Hitmotop, PirateSearch, HttpPage, HtmlDocument };
})(typeof self !== 'undefined' ? self : globalThis);
