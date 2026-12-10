import { LibMedia } from "../libmedia/libmedia.js";
import { LibMidi, createUnlockingAudioContext } from "../libmidi/libmidi.js";
import { codeMap, KeyRepeatManager } from "./key.js";
import { EventQueue } from "./eventqueue.js";
import { initKbdListeners, setKbdHandler, kbdWidth, kbdHeight } from "./screenKbd.js?v=10";

// we need to import natives here, don't use System.loadLibrary
// since CheerpJ fails to load them in firefox and we can't set breakpoints
import canvasFontNatives from "../libjs/libcanvasfont.js";
import canvasGraphicsNatives from "../libjs/libcanvasgraphics.js";
import gles2Natives from "../libjs/libgles2.js";
import jsReferenceNatives from "../libjs/libjsreference.js";
import mediaBridgeNatives from "../libjs/libmediabridge.js";
import midiBridgeNatives from "../libjs/libmidibridge.js";

const evtQueue = new EventQueue();
const sp = new URLSearchParams(location.search);
const gameId = sp.get('app')?.replace(/^brain-school-v1-/, '');
const numberControlGames = [
    'colors', 'ascending', 'sequence', 'digits', 'elevator', 'color-memory',
    'arithmetic', 'pyramid', 'color-math',
];
const choiceControlPanels = new Map([
    ['stack', 'color-controls'],
    ['operators', 'operator-controls'],
]);
const answerPanel = choiceControlPanels.get(gameId) ?? (numberControlGames.includes(gameId) ? 'left-keys' : null);
const usesCanvasArrows = gameId === 'stack' || gameId === 'path';
const schoolRound = sp.get('schoolRound') === '1' && window.parent !== window;

const cheerpjWebRoot = '/app'+location.pathname.replace(/\/[^/]*$/,'');

let isMobile = sp.get('mobile');

let display = null;
let screenCtx = null;

let fractionScale = sp.get('fractionScale') || (localStorage && localStorage.getItem("pl.zb3.freej2me.fractionScale") === "true");
let scaleSet = false;
let waitingForRound = schoolRound;
let roundResult = null;
let resultSent = false;

const keyRepeatManager = new KeyRepeatManager();

window.evtQueue = evtQueue;

function autoscale() {
    if (!scaleSet) return;

    let screenWidth = window.innerWidth;
    let screenHeight = window.innerHeight;

    if (answerPanel) {
        document.body.dataset.answerControls = answerPanel;
        const controls = document.getElementById(answerPanel);
        const controlsHeight = controls.offsetHeight;
        document.body.style.setProperty('--answer-controls-height', `${controlsHeight}px`);
        screenWidth -= 8;
        screenHeight -= controlsHeight + 8;
    } else if (isMobile && !usesCanvasArrows) {
        document.getElementById('left-keys').style.display = '';
        document.getElementById('right-keys').style.display = '';

        if (screenWidth > screenHeight) {
            document.body.classList.add('kbd-landscape');
            document.body.classList.remove('kbd-portrait');
            screenWidth = screenWidth - 2*kbdWidth;
        } else {
            document.body.classList.add('kbd-portrait');
            document.body.classList.remove('kbd-landscape');
            screenHeight = screenHeight - kbdHeight;
        }
    }

    let scale = Math.min(
        screenWidth/screenCtx.canvas.width,
        screenHeight/screenCtx.canvas.height
    );

    if (!fractionScale) {
        scale = scale|0;
    }

    display.style.zoom = scale;
}

// Coordinates use fractions of the original canvas, independently of zoom.
const canvasButtonTargets = [
    {key: 'F1', left: 0, right: .29, top: .92, bottom: 1},
    {key: 'F2', left: .71, right: 1, top: .92, bottom: 1},
    {key: 'ArrowUp', left: .44, right: .56, top: .26, bottom: .33},
    {key: 'ArrowDown', left: .44, right: .56, top: .84, bottom: .92},
];
const canvasArrowTargets = [
    ...canvasButtonTargets,
    {key: 'ArrowLeft', left: .32, right: .44, top: .78, bottom: .88},
    {key: 'ArrowRight', left: .56, right: .68, top: .78, bottom: .88},
    {key: 'ArrowUp', left: .44, right: .56, top: .74, bottom: .82},
    {key: 'ArrowDown', left: .44, right: .56, top: .82, bottom: .84},
];

function sendKey(isDown, key) {
    const symbol = key.startsWith('Digit') ? key.charCodeAt(5) : 0;
    keyRepeatManager.post(isDown, key, {symbol, ctrlKey: false, shiftKey: false});
}

function tapKey(key) {
    sendKey(true, key);
    sendKey(false, key);
}

function setListeners() {
    setKbdHandler(sendKey);

    function handleKeyEvent(e) {
        const isDown = e.type === 'keydown';

        if (codeMap[e.code]) {
            keyRepeatManager.post(isDown, e.code, {
                symbol: e.key.length == 1 ? e.key.charCodeAt(0) : '\x00',
                ctrlKey: e.ctrlKey,
                shiftKey: e.shiftKey
            })
        }
        e.preventDefault();
    }

    display.addEventListener('keydown', handleKeyEvent);
    display.addEventListener('keyup', handleKeyEvent);

    keyRepeatManager.register((kind, key, args) => {
        if (kind === 'click') {
            if (key === 'Maximize') {
                fractionScale = !fractionScale;
                localStorage && localStorage.setItem("pl.zb3.freej2me.fractionScale", fractionScale);
                autoscale();
            }
        } else if (codeMap[key]) {
            console.log('queuin event');
            evtQueue.queueEvent({
                kind: kind === 'up' ? 'keyup' : 'keydown',
                args: [codeMap[key], args.symbol, args.ctrlKey, args.shiftKey]
            });
        }
    });

    if (answerPanel || usesCanvasArrows) {
        const targets = usesCanvasArrows ? canvasArrowTargets : canvasButtonTargets;
        display.addEventListener('click', event => {
            const bounds = display.getBoundingClientRect();
            const x = (event.clientX - bounds.left) / bounds.width;
            const y = (event.clientY - bounds.top) / bounds.height;
            const target = targets.find(({left, right, top, bottom}) =>
                x >= left && x < right && y >= top && y < bottom
            );
            if (target) tapKey(target.key);
        });
    } else {
        setPointerListeners();
    }

    document.addEventListener('mousedown', e => {
        console.log('refocus');
        setTimeout(() => display.focus(), 20);
        ;
    });

    display.addEventListener('blur', e => {
        console.log('refocus');
        // it doesn't work without any timeout
        setTimeout(() => display.focus(), 10);
        ;
    });

    window.addEventListener('resize', autoscale);

    initKbdListeners();
}

function observeRoundText(text) {
    if (!schoolRound || resultSent || typeof text !== 'string') return;

    if (waitingForRound && text.trim() === 'Press OK to start.') {
        waitingForRound = false;
        // Let the game finish drawing the instructions before delivering OK.
        setTimeout(() => tapKey('F1'), 100);
        setTimeout(() => document.getElementById('round-loading')?.remove(), 250);
    }

    const answers = text.match(/^Correct Answers:\s*(\d+)\s*\/\s*(\d+)\s*$/i);
    if (answers && !roundResult) {
        roundResult = {correct: Number(answers[1]), total: Number(answers[2])};
        setTimeout(sendRoundResult, 350);
    }

    const score = text.match(/^Score:\s*(\d+(?:\.\d+)?)\s*BW\s*$/i);
    if (score && roundResult) {
        roundResult.score = Number(score[1]);
        sendRoundResult();
    }
}

function sendRoundResult() {
    if (resultSent) return;
    resultSent = true;
    window.parent.postMessage({type: 'school-round-result', ...roundResult}, location.origin);
}

function setPointerListeners() {
    let mouseDown = false;
    let noMouse = false;

    display.addEventListener('mousedown', async e => {
        display.focus();
        if (noMouse) return;

        evtQueue.queueEvent({
            kind: 'pointerpressed',
            x: e.offsetX / display.currentCSSZoom | 0,
            y: e.offsetY / display.currentCSSZoom | 0,
        });

        mouseDown = true;

        e.preventDefault();
    });

    display.addEventListener('mousemove', async e => {
        if (noMouse) return;
        if (!mouseDown) return;

        evtQueue.queueEvent({
            kind: 'pointerdragged',
            x: e.offsetX / display.currentCSSZoom | 0,
            y: e.offsetY / display.currentCSSZoom | 0,
        });

        e.preventDefault();
    });

    document.addEventListener('mouseup', async e => {
        if (noMouse) return;
        if (!mouseDown) return;

        mouseDown = false;

        evtQueue.queueEvent({
            kind: 'pointerreleased',
            x: (e.pageX - display.offsetLeft) / display.currentCSSZoom | 0,
            y: (e.pageY - display.offsetTop) / display.currentCSSZoom | 0,
        });

        e.preventDefault();
    });


    display.addEventListener('touchstart', async e => {
        display.focus();
        noMouse = true;

        evtQueue.queueEvent({
            kind: 'pointerpressed',
            x: (e.changedTouches[0].pageX - display.offsetLeft) / display.currentCSSZoom | 0,
            y: (e.changedTouches[0].pageY - display.offsetTop) / display.currentCSSZoom | 0,
        });

        e.preventDefault();
    }, {passive: false});

    display.addEventListener('touchmove', async e => {
        noMouse = true;

        evtQueue.queueEvent({
            kind: 'pointerdragged',
            x: (e.changedTouches[0].pageX - display.offsetLeft) / display.currentCSSZoom | 0,
            y: (e.changedTouches[0].pageY - display.offsetTop) / display.currentCSSZoom | 0,
        });

        e.preventDefault();
    }, {passive: false});

    display.addEventListener('touchend', async e => {
        noMouse = true;

        evtQueue.queueEvent({
            kind: 'pointerreleased',
            x: (e.changedTouches[0].pageX - display.offsetLeft) / display.currentCSSZoom | 0,
            y: (e.changedTouches[0].pageY - display.offsetTop) / display.currentCSSZoom | 0,
        });

        e.preventDefault();
    });
}

function setFaviconFromBuffer(arrayBuffer) {
    const blob = new Blob([arrayBuffer], { type: 'image/png' });

    const reader = new FileReader();
    reader.onload = function() {
        const dataURL = reader.result;

        let link = document.querySelector("link[rel*='icon']");
        if (!link) {
            link = document.createElement('link');
            link.setAttribute('rel', 'icon');
            document.head.appendChild(link);
        }
        link.setAttribute('href', dataURL);
    };
    reader.readAsDataURL(blob);
}

async function ensureAppInstalled(lib, appId) {
    const appFile = await cjFileBlob("/files/" + appId + "/app.jar");

    if (!appFile) {
        const launcherUtil = await lib.pl.zb3.freej2me.launcher.LauncherUtil;

        await launcherUtil.installFromBundle(cheerpjWebRoot + "/apps/", appId);
    }
}

async function init() {
    document.getElementById("loading").textContent = "Načítání herního prostředí…";

    display = document.getElementById('display');
    screenCtx = display.getContext('2d');

    if (schoolRound) {
        const loadingCover = document.getElementById('round-loading');
        loadingCover.hidden = false;
        // Keep the original controls available if the game presents an unexpected screen.
        setTimeout(() => loadingCover.remove(), 22000);
    }
    setListeners();

    window.libmidi = new LibMidi(createUnlockingAudioContext());
    await window.libmidi.init().catch(err => {
    console.error(err);
    const loading = document.getElementById('loading');
    loading.hidden = false;
    loading.textContent = 'Hru se nepodařilo načíst. Ověř internet, HTTPS a dostupnost CheerpJ. Zkus znovu načíst stránku.';
});
    window.libmidi.midiPlayer.addEventListener('end-of-media', e => {
        window.evtQueue.queueEvent({kind: 'player-eom', player: e.target});
    })
    window.libmedia = new LibMedia();

    await cheerpjInit({
        enableDebug: false,
        natives: {
            ...canvasFontNatives,
            ...canvasGraphicsNatives,
            ...gles2Natives,
            ...jsReferenceNatives,
            ...mediaBridgeNatives,
            ...midiBridgeNatives,
            async Java_pl_zb3_freej2me_bridge_graphics_CanvasGraphics_drawText(lib, ctx, text, x, y) {
                await canvasGraphicsNatives.Java_pl_zb3_freej2me_bridge_graphics_CanvasGraphics_drawText(lib, ctx, text, x, y);
                observeRoundText(text);
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_setTitle(lib, title) {
                document.title = title;
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_setIcon(lib, iconBytes) {
                if (iconBytes) {
                    setFaviconFromBuffer(iconBytes.buffer);
                }
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_getScreenCtx(lib) {
                return screenCtx;
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_setCanvasSize(lib, width, height) {
                if (!scaleSet) {
                    document.getElementById('loading').hidden = true;
                    display.style.display = '';
                    scaleSet = true;
                    display.focus();
                }
                screenCtx.canvas.width = width;
                screenCtx.canvas.height = height;
                autoscale();
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_waitForAndDispatchEvents(lib, listener) {
                const KeyEvent = await lib.pl.zb3.freej2me.bridge.shell.KeyEvent;
                const PointerEvent = await lib.pl.zb3.freej2me.bridge.shell.PointerEvent;

                const evt = await evtQueue.waitForEvent();
                if (evt.kind == 'keydown') {
                    await listener.keyPressed(await new KeyEvent(...evt.args));
                } else if (evt.kind == 'keyup') {
                    await listener.keyReleased(await new KeyEvent(...evt.args));
                } else if (evt.kind == 'pointerpressed') {
                    await listener.pointerPressed(await new PointerEvent(evt.x, evt.y));
                } else if (evt.kind == 'pointerdragged') {
                    await listener.pointerDragged(await new PointerEvent(evt.x, evt.y));
                } else if (evt.kind == 'pointerreleased') {
                    await listener.pointerReleased(await new PointerEvent(evt.x, evt.y));
                } else if (evt.kind == 'player-eom') {
                    await listener.playerEOM(evt.player);
                } else if (evt.kind == 'player-video-frame') {
                    await listener.playerVideoFrame(evt.player);
                }
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_restart(lib) {
                location.reload();
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_exit(lib) {
                location.href = './';
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_sthop(lib) {
                debugger;
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_say(lib, sth) {
                console.log('[say]', sth);
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_sayObject(lib, label, obj) {
                debugger;
                console.log('[sayobject]', label, obj);
            }
        }
    });

    document.getElementById("loading").textContent = "Načítání hry…";

    const lib = await cheerpjRunLibrary(cheerpjWebRoot+"/freej2me-web.jar");

    const FreeJ2ME = await lib.org.recompile.freej2me.FreeJ2ME;

    let args;

    if (sp.get('app')) {
        const app = sp.get('app');
        await ensureAppInstalled(lib, app);

        args = ['app', sp.get('app')];
    } else {
        args = ['jar', cheerpjWebRoot+"/jar/" + (sp.get('jar') || "game.jar")];
    }

    FreeJ2ME.main(args).catch(e => {
        e.printStackTrace();
        document.getElementById('loading').textContent = 'Hra se nepodařila spustit. Zkus obnovit stránku.';
    });


}

init().catch(err => {
    console.error(err);
    document.getElementById('round-loading')?.remove();
    const loading = document.getElementById('loading');
    loading.hidden = false;
    loading.textContent = 'Hru se nepodařilo načíst. Ověř internet, HTTPS a dostupnost CheerpJ. Zkus znovu načíst stránku.';
});
