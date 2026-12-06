(function (root) {
    'use strict';

    class Cover {
        #bytes;
        #mime;

        constructor(bytes, mime) {
            this.#bytes = bytes;
            this.#mime = mime || 'image/jpeg';
        }

        get bytes() {
            return this.#bytes;
        }

        get mime() {
            return this.#mime;
        }
    }

    class Id3Fields {
        constructor({ title, artist, albumArtist, album, trackNumber, discNumber, year, genre, comment }) {
            this.title = title;
            this.artist = artist;
            this.albumArtist = albumArtist;
            this.album = album;
            this.trackNumber = trackNumber;
            this.discNumber = discNumber;
            this.year = year;
            this.genre = genre;
            this.comment = comment;
        }
    }

    class Bytes {
        static ascii(value) {
            return new Uint8Array([...String(value || '')].map((character) => character.charCodeAt(0)));
        }

        static utf16le(value) {
            const text = String(value || '');
            const out = new Uint8Array(2 + text.length * 2);
            out[0] = 0xff;
            out[1] = 0xfe;
            for (let index = 0; index < text.length; index += 1) {
                const code = text.charCodeAt(index);
                out[2 + index * 2] = code & 0xff;
                out[3 + index * 2] = (code >> 8) & 0xff;
            }
            return out;
        }

        static be32(value) {
            return new Uint8Array([
                (value >>> 24) & 0xff,
                (value >>> 16) & 0xff,
                (value >>> 8) & 0xff,
                value & 0xff
            ]);
        }

        static syncsafe(value) {
            return new Uint8Array([
                (value >>> 21) & 0x7f,
                (value >>> 14) & 0x7f,
                (value >>> 7) & 0x7f,
                value & 0x7f
            ]);
        }

        static concat(chunks) {
            const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
            const out = new Uint8Array(total);
            let offset = 0;
            for (const chunk of chunks) {
                out.set(chunk, offset);
                offset += chunk.length;
            }
            return out;
        }
    }

    class Id3Frame {
        static #HEADER = new Uint8Array([0, 0]);

        static text(id, value) {
            if (value === undefined || value === null || value === '') return null;
            const payload = Bytes.concat([new Uint8Array([0x01]), Bytes.utf16le(value)]);
            return Bytes.concat([Bytes.ascii(id), Bytes.be32(payload.length), Id3Frame.#HEADER, payload]);
        }

        static picture(cover) {
            if (!cover || !cover.bytes || !cover.bytes.length) return null;
            const payload = Bytes.concat([
                new Uint8Array([0x00]),
                Bytes.ascii(cover.mime),
                new Uint8Array([0x00, 0x03]),
                new Uint8Array([0x00]),
                new Uint8Array(cover.bytes)
            ]);
            return Bytes.concat([
                Bytes.ascii('APIC'),
                Bytes.be32(payload.length),
                Id3Frame.#HEADER,
                payload
            ]);
        }
    }

    class Id3Tagger {
        static strip(bytes) {
            const data = new Uint8Array(bytes);
            if (data.length < 10) return data;
            if (data[0] !== 0x49 || data[1] !== 0x44 || data[2] !== 0x33) return data;
            const size = ((data[6] & 0x7f) << 21) | ((data[7] & 0x7f) << 14) | ((data[8] & 0x7f) << 7) | (data[9] & 0x7f);
            return data.subarray(10 + size);
        }

        static build(fields, cover) {
            const frames = [
                Id3Frame.text('TIT2', fields.title),
                Id3Frame.text('TPE1', fields.artist),
                Id3Frame.text('TPE2', fields.albumArtist || fields.artist),
                Id3Frame.text('TALB', fields.album),
                Id3Frame.text('TRCK', fields.trackNumber),
                Id3Frame.text('TPOS', fields.discNumber),
                Id3Frame.text('TDRC', fields.year),
                Id3Frame.text('TCON', fields.genre),
                Id3Frame.text('TXXX', fields.comment),
                Id3Frame.picture(cover)
            ].filter(Boolean);

            const body = Bytes.concat(frames);
            return Bytes.concat([
                new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00]),
                Bytes.syncsafe(body.length),
                body
            ]);
        }

        static tag(audio, fields, cover) {
            return Bytes.concat([Id3Tagger.build(fields, cover), Id3Tagger.strip(audio)]);
        }
    }

    root.FisherId3 = { Cover, Id3Fields, Id3Tagger };
})(typeof self !== 'undefined' ? self : globalThis);
