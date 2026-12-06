(function (root) {
    'use strict';

    const { Cover, Id3Fields } = root.FisherId3;

    class Codec {
        static MP3 = 'mp3';
        static FLAC = 'flac';

        static extensionOf(codec) {
            return codec === Codec.FLAC ? Codec.FLAC : Codec.MP3;
        }

        static mimeOf(codec) {
            return codec === Codec.FLAC ? 'audio/flac' : 'audio/mpeg';
        }
    }

    class Account {
        #login;
        #uid;
        #hasPlus;

        constructor(raw) {
            this.#login = raw.login || '';
            this.#uid = raw.uid || null;
            this.#hasPlus = Boolean(raw.hasPlus);
        }

        get login() {
            return this.#login;
        }

        get uid() {
            return this.#uid;
        }

        get hasPlus() {
            return this.#hasPlus;
        }

        get plain() {
            return { login: this.#login, uid: this.#uid, hasPlus: this.#hasPlus };
        }
    }

    class Track {
        #fields;

        constructor(fields) {
            this.#fields = fields;
        }

        static fromRaw(raw, position) {
            const track = raw && raw.track ? raw.track : raw;
            if (!track || !track.id) return null;
            const album = (track.albums || [])[0] || {};
            const artists = track.artists || [];
            const artistLine = artists.map((item) => item.name).filter(Boolean).join(', ');
            const positionIndex = album.trackPosition && album.trackPosition.index
                ? album.trackPosition.index
                : (Number(position) || 0) + 1;
            return new Track({
                id: String(track.id),
                title: track.title || '',
                artist: artistLine,
                albumArtist: artistLine,
                album: album.title || '',
                albumYear: album.year || '',
                albumId: album.id ? String(album.id) : null,
                artistIds: artists.map((item) => (item.id ? String(item.id) : null)).filter(Boolean),
                trackNumber: String(positionIndex),
                discNumber: album.trackPosition && album.trackPosition.volume
                    ? String(album.trackPosition.volume)
                    : '1',
                genre: album.genre || '',
                durationMs: track.durationMs || 0,
                available: track.available !== false,
                coverUri: Track.#coverOf(track)
            });
        }

        static fromPlain(fields) {
            return new Track({ ...fields });
        }

        static #coverOf(track) {
            if (track.coverUri) return track.coverUri;
            const album = (track.albums || [])[0];
            if (album && album.coverUri) return album.coverUri;
            const artist = (track.artists || [])[0];
            if (artist && artist.cover && artist.cover.uri) return artist.cover.uri;
            return null;
        }

        get id() {
            return this.#fields.id;
        }

        get title() {
            return this.#fields.title;
        }

        get artist() {
            return this.#fields.artist;
        }

        get albumArtist() {
            return this.#fields.albumArtist;
        }

        get album() {
            return this.#fields.album;
        }

        get albumYear() {
            return this.#fields.albumYear;
        }

        get albumId() {
            return this.#fields.albumId;
        }

        get artistIds() {
            return this.#fields.artistIds;
        }

        get trackNumber() {
            return this.#fields.trackNumber;
        }

        get discNumber() {
            return this.#fields.discNumber;
        }

        get genre() {
            return this.#fields.genre;
        }

        get durationMs() {
            return this.#fields.durationMs;
        }

        get available() {
            return this.#fields.available;
        }

        get coverUri() {
            return this.#fields.coverUri;
        }

        get plain() {
            return { ...this.#fields };
        }

        get tagFields() {
            return new Id3Fields({
                title: this.#fields.title,
                artist: this.#fields.artist,
                albumArtist: this.#fields.albumArtist,
                album: this.#fields.album,
                trackNumber: this.#fields.trackNumber,
                discNumber: this.#fields.discNumber,
                year: String(this.#fields.albumYear || ''),
                genre: this.#fields.genre,
                comment: 'source: yandex'
            });
        }

        inAlbum(album, discNumber, trackNumber) {
            return new Track({
                ...this.#fields,
                album: album.title,
                albumYear: album.year,
                albumId: album.id,
                albumArtist: album.artistLine || this.#fields.artist,
                genre: album.genre || this.#fields.genre,
                discNumber: String(discNumber),
                trackNumber: String(trackNumber),
                coverUri: this.#fields.coverUri || album.coverUri
            });
        }
    }

    class Artist {
        #id;
        #name;

        constructor(raw) {
            const artist = raw || {};
            this.#id = artist.id ? String(artist.id) : null;
            this.#name = artist.name || '';
        }

        get id() {
            return this.#id;
        }

        get name() {
            return this.#name;
        }

        get plain() {
            return { id: this.#id, name: this.#name };
        }
    }

    class Album {
        #fields;

        constructor(fields) {
            this.#fields = fields;
        }

        static fromRaw(raw) {
            const album = raw || {};
            const artists = (album.artists || [])
                .map((item) => ({ id: item.id ? String(item.id) : null, name: item.name || '' }))
                .filter((item) => item.name);
            return new Album({
                id: album.id ? String(album.id) : null,
                title: album.title || 'album',
                year: album.year || '',
                genre: album.genre || '',
                trackCount: album.trackCount || 0,
                available: album.available !== false,
                coverUri: album.coverUri || (album.cover && album.cover.uri) || null,
                artists,
                artistIds: artists.map((item) => item.id).filter(Boolean)
            });
        }

        static fromPlain(fields) {
            return new Album({ ...fields });
        }

        static tracksOf(rawAlbum) {
            const album = Album.fromRaw(rawAlbum);
            const tracks = [];
            (rawAlbum.volumes || []).forEach((volume, volumeIndex) => {
                (volume || []).forEach((raw, index) => {
                    const track = Track.fromRaw(raw, index);
                    if (track) tracks.push(track.inAlbum(album, volumeIndex + 1, index + 1));
                });
            });
            return { album, tracks };
        }

        get id() {
            return this.#fields.id;
        }

        get title() {
            return this.#fields.title;
        }

        get year() {
            return this.#fields.year;
        }

        get genre() {
            return this.#fields.genre;
        }

        get trackCount() {
            return this.#fields.trackCount;
        }

        get available() {
            return this.#fields.available;
        }

        get coverUri() {
            return this.#fields.coverUri;
        }

        get artists() {
            return this.#fields.artists;
        }

        get artistIds() {
            return this.#fields.artistIds;
        }

        get artistLine() {
            return this.#fields.artists.map((item) => item.name).join(', ');
        }

        get plain() {
            return { ...this.#fields };
        }
    }

    class Playlist {
        #title;
        #owner;
        #uid;
        #kind;
        #tracks;
        #albums;

        constructor(raw) {
            this.#title = raw.title || 'playlist';
            this.#owner = (raw.owner && raw.owner.login) || '';
            this.#uid = (raw.owner && raw.owner.uid) || null;
            this.#kind = raw.kind;
            this.#tracks = (raw.tracks || [])
                .map((entry, index) => Track.fromRaw(entry, index))
                .filter(Boolean);
            const albums = new Map();
            (raw.tracks || []).forEach((entry) => {
                const track = entry && entry.track ? entry.track : entry;
                const album = ((track && track.albums) || [])[0];
                if (!album || !album.id) return;
                const id = String(album.id);
                if (albums.has(id)) return;
                albums.set(id, Album.fromRaw(album));
            });
            this.#albums = [...albums.values()];
        }

        get title() {
            return this.#title;
        }

        get owner() {
            return this.#owner;
        }

        get uid() {
            return this.#uid;
        }

        get kind() {
            return this.#kind;
        }

        get tracks() {
            return this.#tracks;
        }

        get albums() {
            return this.#albums;
        }

        get trackCount() {
            return this.#tracks.length;
        }

        get plain() {
            return {
                title: this.#title,
                owner: this.#owner,
                uid: this.#uid,
                kind: this.#kind,
                trackCount: this.trackCount,
                tracks: this.#tracks.map((track) => track.plain)
            };
        }
    }

    class DownloadItem {
        #codec;
        #bitrate;
        #infoUrl;

        constructor(raw) {
            this.#codec = raw.codec === Codec.FLAC ? Codec.FLAC : Codec.MP3;
            this.#bitrate = Number(raw.bitrateInKbps) || 0;
            this.#infoUrl = raw.downloadInfoUrl || '';
        }

        static listOf(rawItems) {
            return (rawItems || []).map((item) => new DownloadItem(item));
        }

        static pick(items, preferLossless) {
            if (!items.length) throw new Error('нет доступных вариантов загрузки');
            const flac = items.find((item) => item.codec === Codec.FLAC);
            const bestMp3 = items
                .filter((item) => item.codec === Codec.MP3)
                .sort((left, right) => right.bitrate - left.bitrate)[0];
            if (preferLossless && flac) return flac;
            return bestMp3 || flac;
        }

        get codec() {
            return this.#codec;
        }

        get bitrate() {
            return this.#bitrate;
        }

        get infoUrl() {
            return this.#infoUrl;
        }

        get plain() {
            return { codec: this.#codec, bitrateInKbps: this.#bitrate, downloadInfoUrl: this.#infoUrl };
        }
    }

    class DownloadLink {
        static #tag(xml, name) {
            const match = xml.match(new RegExp(`<${name}>([^<]*)</${name}>`));
            return match ? match[1] : null;
        }

        static fromXml(xml) {
            const host = DownloadLink.#tag(xml, 'host');
            const path = DownloadLink.#tag(xml, 'path');
            const timestamp = DownloadLink.#tag(xml, 'ts');
            const signature = DownloadLink.#tag(xml, 's');
            if (!host || !path || !timestamp || !signature) throw new Error('download xml broken');
            const kind = path.includes('/flac') || xml.includes('flac') ? Codec.FLAC : Codec.MP3;
            return `https://${host}/get-${kind}/${signature}/${timestamp}${path}`;
        }
    }

    class ArtistAlbums {
        #albums;
        #total;

        constructor(raw) {
            const result = raw || {};
            this.#albums = (result.albums || []).map((album) => Album.fromRaw(album));
            this.#total = (result.pager && result.pager.total) || this.#albums.length;
        }

        get albums() {
            return this.#albums;
        }

        get total() {
            return this.#total;
        }

        get plain() {
            return {
                albums: this.#albums.map((album) => album.plain),
                total: this.#total
            };
        }
    }

    class YandexApi {
        static BASE = 'https://api.music.yandex.ru';
        static #HEADERS = {
            'x-yandex-music-client': 'YandexMusicWebNext/1.0.0',
            'x-requested-with': 'XMLHttpRequest'
        };
        static #shared = null;
        #base;

        constructor(base) {
            this.#base = base || YandexApi.BASE;
        }

        static shared() {
            if (!YandexApi.#shared) YandexApi.#shared = new YandexApi();
            return YandexApi.#shared;
        }

        async #json(path) {
            const response = await fetch(this.#base + path, {
                headers: YandexApi.#HEADERS,
                credentials: 'include'
            });
            const text = await response.text();
            let data = null;
            try {
                data = JSON.parse(text);
            } catch (error) {
                throw new Error(`api ${response.status}: ${text.slice(0, 120)}`);
            }
            if (!response.ok || data.error) {
                throw new Error(`api ${response.status}: ${(data.error && data.error.name) || 'error'}`);
            }
            return data;
        }

        async account() {
            const data = await this.#json('/account/about');
            return new Account(data.result || {});
        }

        async playlistByKind(uid, kind) {
            const data = await this.#json(`/users/${uid}/playlists/${kind}`);
            return new Playlist(data.result || {});
        }

        async playlistByUuid(uuid) {
            const data = await this.#json(`/playlist/${uuid}?richTracks=true`);
            return new Playlist(data.result || {});
        }

        async likedPlaylist() {
            const me = await this.account();
            if (!me.uid) throw new Error('не вижу аккаунт — войди в Яндекс.Музыку');
            return this.playlistByKind(me.uid, 3);
        }

        async albumTracks(albumId) {
            const data = await this.#json(`/albums/${albumId}/with-tracks`);
            return Album.tracksOf(data.result || {});
        }

        async artistAlbums(artistId) {
            const data = await this.#json(`/artists/${artistId}/direct-albums`);
            return new ArtistAlbums(data.result);
        }

        async artist(artistId) {
            const data = await this.#json(`/artists/${artistId}`);
            const result = data.result || {};
            return new Artist(result.artist || result);
        }

        async downloadItems(trackId, preferLossless) {
            const quality = preferLossless ? 'lossless' : 'normal';
            const data = await this.#json(`/tracks/${trackId}/download-info?quality=${quality}`);
            return DownloadItem.listOf(data.result);
        }

        async cover(uri, size) {
            if (!uri) return null;
            const url = `https://${uri.replace('%%', size || '600x600')}`;
            const response = await fetch(url, { credentials: 'omit' });
            if (!response.ok) return null;
            const buffer = await response.arrayBuffer();
            const type = response.headers.get('content-type') || 'image/jpeg';
            return new Cover(new Uint8Array(buffer), type.split(';')[0]);
        }
    }

    root.FisherYm = {
        Codec,
        Account,
        Track,
        Album,
        Artist,
        Playlist,
        DownloadItem,
        DownloadLink,
        ArtistAlbums,
        YandexApi
    };
})(typeof self !== 'undefined' ? self : globalThis);
