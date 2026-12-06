(function (root) {
    'use strict';

    class Clock {
        static now() {
            return Date.now();
        }

        static wait(milliseconds) {
            return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(milliseconds) || 0)));
        }
    }

    class Text {
        static normalize(value) {
            return String(value || '')
                .toLowerCase()
                .replace(/ё/g, 'е')
                .replace(/[^\p{L}\p{N}]+/gu, ' ')
                .trim();
        }

        static wordHit(needle, haystack) {
            const words = Text.normalize(needle).split(' ').filter(Boolean);
            if (!words.length) return 0;
            const hay = Text.normalize(haystack);
            const hits = words.filter((word) => word.length > 1 && hay.includes(word)).length;
            return hits / words.length;
        }

        static titleScore(left, right) {
            const first = Text.normalize(left);
            const second = Text.normalize(right);
            if (!first || !second) return 0;
            if (first === second) return 1;
            if (first.includes(second) || second.includes(first)) return 0.9;
            return Text.wordHit(left, right);
        }
    }

    class Duration {
        static seconds(value) {
            return Number(value) || 0;
        }

        static score(trackMilliseconds, candidateSeconds) {
            if (!trackMilliseconds || !candidateSeconds) return 0.5;
            const delta = Math.abs(trackMilliseconds / 1000 - candidateSeconds);
            if (delta <= 4) return 1;
            if (delta <= 10) return 0.6;
            return 0;
        }

        static format(seconds) {
            const total = Math.round(Number(seconds) || 0);
            return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
        }
    }

    class MatchScore {
        #artist;
        #title;
        #duration;

        constructor(artist, title, duration) {
            this.#artist = artist;
            this.#title = title;
            this.#duration = duration;
        }

        static between(track, candidate) {
            return new MatchScore(
                Text.wordHit(track.artist, candidate.artist),
                Text.titleScore(track.title, candidate.title),
                Duration.score(track.durationMs, candidate.duration)
            );
        }

        get total() {
            return this.#artist * 0.35 + this.#title * 0.45 + this.#duration * 0.2;
        }

        get durationMismatch() {
            return this.#duration === 0;
        }
    }

    class DownloadPath {
        static #FORBIDDEN = /[<>:"\\/|?*\u0000-\u001f]/g;
        #segments;

        constructor(segments) {
            this.#segments = segments;
        }

        static segment(value, fallback) {
            const cleaned = String(value || '')
                .replace(DownloadPath.#FORBIDDEN, '_')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 120)
                .replace(/[. ]+$/, '');
            if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
            return cleaned;
        }

        static root(folder) {
            const parts = String(folder || 'YandexMusic')
                .replace(/^[\\/]+|[\\/]+$/g, '')
                .split('/')
                .filter(Boolean)
                .map((part) => DownloadPath.segment(part, 'folder'));
            return new DownloadPath(parts.length ? parts : ['YandexMusic']);
        }

        get value() {
            return this.#segments.join('/');
        }

        child(name, fallback) {
            return new DownloadPath([...this.#segments, DownloadPath.segment(name, fallback)]);
        }

        file(track, extension) {
            const name = `${DownloadPath.segment(track.artist, 'Unknown')} - ${DownloadPath.segment(track.title, track.id)}.${extension}`;
            return `${this.value}/${name}`;
        }
    }

    class JobStatus {
        static WAITING = 'waiting';
        static RUNNING = 'running';
        static DONE = 'done';
        static FAILED = 'failed';
        static STOPPED = 'stopped';
    }

    class JobKind {
        static PLAYLIST = 'playlist';
        static ALBUM = 'album';
        static ARTIST = 'artist';
        static LIKED = 'liked';
    }

    class TargetType {
        static PLAYLIST = 'playlist';
        static ALBUM = 'album';
        static ARTIST = 'artist';
    }

    class TrackStatus {
        static WAITING = 'wait';
        static WORKING = 'working';
        static DONE = 'ok';
        static FAILED = 'fail';
    }

    class MessageType {
        static PING = 'PING';
        static COLLECT_PLAYLIST = 'COLLECT_PLAYLIST';
        static COLLECT_LIKED = 'COLLECT_LIKED';
        static COLLECT_ARTIST = 'COLLECT_ARTIST';
        static ARTIST_ALBUMS = 'ARTIST_ALBUMS';
        static ALBUM_TRACKS = 'ALBUM_TRACKS';
        static ACCOUNT = 'YM_ACCOUNT';
        static DOWNLOAD_INFO = 'YM_DOWNLOAD_INFO';
        static PROBE_TRACK = 'YM_PROBE_TRACK';
        static START = 'START';
        static START_RECURSIVE = 'START_RECURSIVE';
        static STOP = 'STOP';
        static STATE = 'STATE';
        static STATUS = 'TRACK_STATUS';
        static STATUSES = 'TRACK_STATUSES';
        static GET_STATE = 'GET_STATE';
        static CANCEL = 'CANCEL';
        static GET_SNAPSHOT = 'GET_SNAPSHOT';
        static GET_ACCOUNT = 'GET_ACCOUNT';
        static SET_SETTINGS = 'SET_SETTINGS';
        static SAVE_FOLDER = 'SAVE_FOLDER';
        static DIAGNOSE = 'DIAGNOSE';
        static RESET_DONE = 'RESET_DONE';
    }

    root.FisherUtil = {
        Clock,
        Text,
        Duration,
        MatchScore,
        DownloadPath,
        TrackStatus,
        JobStatus,
        JobKind,
        TargetType,
        MessageType
    };
})(typeof self !== 'undefined' ? self : globalThis);
