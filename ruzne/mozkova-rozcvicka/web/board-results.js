'use strict';

const BoardResults = (() => {
    const storageKey = 'mozkova-rozcvicka.board-results.v1';

    function exportData(records) {
        return JSON.stringify({version: 1, records}, null, 2);
    }

    function parse(data, validGame) {
        const parsed = JSON.parse(data);
        if (parsed?.version !== 1 || !Array.isArray(parsed.records) ||
            !parsed.records.every(result => SchoolLeaderboard.validScore(result) && validGame(result.game))) {
            throw new Error('Invalid board results');
        }
        return merge([], parsed.records);
    }

    function merge(existing, incoming) {
        const records = new Map();
        for (const result of [...existing, ...incoming]) {
            const key = `${result.game}:${result.nickname.toLocaleLowerCase('cs-CZ')}`;
            const previous = records.get(key);
            if (!previous || SchoolLeaderboard.compare(result, previous) < 0) {
                const {game, nickname, correct, total, score} = result;
                records.set(key, {game, nickname, correct, total, score});
            }
        }
        return [...records.values()];
    }

    function read(validGame) {
        const saved = localStorage.getItem(storageKey);
        return saved === null ? [] : parse(saved, validGame);
    }

    function save(incoming, validGame) {
        const merged = merge(read(validGame), incoming);
        localStorage.setItem(storageKey, exportData(merged));
        return merged;
    }

    return {read, save, parse, exportData};
})();
