'use strict';

const SchoolLeaderboard = (() => {
    const relay = 'https://ntfy.sh';
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const secretPattern = /^[a-f0-9]{64}$/;

    function toHex(bytes) {
        return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    }

    function newSecret() {
        return toHex(crypto.getRandomValues(new Uint8Array(32)));
    }

    async function openRoom(secret) {
        if (!secretPattern.test(secret)) throw new Error('Invalid room key');
        const bytes = Uint8Array.from(secret.match(/../g), byte => parseInt(byte, 16));
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        return {
            url: `${relay}/mozkova-${toHex(hash.slice(0, 16))}`,
            key: await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']),
        };
    }

    function nickname(value) {
        return typeof value === 'string'
            ? value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()
            : '';
    }

    function validScore(result) {
        return typeof result?.game === 'string' &&
            nickname(result.nickname) === result.nickname && result.nickname.length > 0 && result.nickname.length <= 24 &&
            Number.isInteger(result.correct) && Number.isInteger(result.total) &&
            result.correct >= 0 && result.correct <= result.total &&
            (result.score === null || (Number.isFinite(result.score) && result.score >= 0));
    }

    async function post(room, payload, maySend = () => true) {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ciphertext = new Uint8Array(
            await crypto.subtle.encrypt({name: 'AES-GCM', iv}, room.key, encoder.encode(JSON.stringify(payload)))
        );
        if (!maySend()) return;
        const body = btoa(String.fromCharCode(...iv, ...ciphertext));
        const response = await fetch(room.url, {
            method: 'POST',
            headers: {'X-Cache': 'no', 'X-Firebase': 'no'},
            body,
            keepalive: true,
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) throw new Error(`Relay returned ${response.status}`);
    }

    function openStream(room, receive) {
        const stream = new EventSource(`${room.url}/sse`);
        stream.onmessage = async event => {
            try {
                const message = JSON.parse(event.data).message;
                if (typeof message !== 'string' || message.length > 2048) return;
                const bytes = Uint8Array.from(atob(message), char => char.charCodeAt(0));
                const plain = await crypto.subtle.decrypt(
                    {name: 'AES-GCM', iv: bytes.slice(0, 12)}, room.key, bytes.slice(12)
                );
                receive(JSON.parse(decoder.decode(plain)));
            } catch {
                // Ignore messages that do not belong to this room.
            }
        };
        return stream;
    }

    // Ask with a random ID only. A closed board never receives a pupil's result.
    async function publish(secret, result) {
        if (!validScore(result)) throw new Error('Invalid result');
        const room = await openRoom(secret);
        const request = toHex(crypto.getRandomValues(new Uint8Array(16)));
        await new Promise((resolve, reject) => {
            const stream = openStream(room, message => {
                if (message?.type === 'ready' && message.request === request) {
                    clearTimeout(timeout);
                    stream.close();
                    resolve();
                }
            });
            const timeout = setTimeout(() => {
                stream.close();
                reject(new Error('Board is not available'));
            }, 8000);
            stream.onopen = () => {
                post(room, {type: 'check', request}).catch(error => {
                    clearTimeout(timeout);
                    stream.close();
                    reject(error);
                });
            };
        });
        await post(room, {type: 'result', request, result});
    }

    async function subscribe(secret, receive, setConnected) {
        const room = await openRoom(secret);
        const pending = new Map();
        let active = true;
        const stream = openStream(room, message => {
            const request = message?.request;
            if (!active || typeof request !== 'string' || !/^[a-f0-9]{32}$/.test(request)) return;
            if (message.type === 'check') {
                const now = Date.now();
                for (const [id, expires] of pending) {
                    if (expires <= now) pending.delete(id);
                }
                pending.set(request, now + 15000);
                post(room, {type: 'ready', request}, () => active).catch(() => pending.delete(request));
            } else if (message.type === 'result' && pending.get(request) > Date.now() && validScore(message.result)) {
                pending.delete(request);
                receive(message.result);
            }
        });
        stream.onopen = () => setConnected(true);
        stream.onerror = () => setConnected(false);
        return () => {
            active = false;
            pending.clear();
            stream.close();
        };
    }

    function compare(a, b) {
        return (b.score ?? -1) - (a.score ?? -1) || b.correct - a.correct;
    }

    function topFive(previous, result) {
        const name = result.nickname.toLocaleLowerCase('cs-CZ');
        const existing = previous.find(entry => entry.nickname.toLocaleLowerCase('cs-CZ') === name);
        if (existing && compare(existing, result) <= 0) return previous;
        return [...previous.filter(entry => entry !== existing), result].sort(compare).slice(0, 5);
    }

    return {newSecret, secretPattern, nickname, validScore, compare, publish, subscribe, topFive};
})();
