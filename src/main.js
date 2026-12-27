//#region Errors
window.onerror = function (message, source, line, column, error) {
  let msg = message;

  if (error && error.stack) {
    msg += `\n${error.stack}`;
  } else {
    msg += `\n@${source}:${line}:${column}`;
  }

  logger.error(msg);
  return true;
};

window.onunhandledrejection = function (event) {
  const err = event.reason;

  let msg = err && err.message ? err.message : String(err);

  if (err && err.stack) {
    msg += `\n${err.stack}`;
  }

  logger.error(msg);
};
//#endregion

//#region Loader
const LOAD_TIMEOUT_MS = 15000;
const CACHE_TAG = String(Date.now());

// Base URL for the rest of the src/ chain.
const CHAIN_BASE = (function () {
  const self = document.currentScript && document.currentScript.src;
  const m = self && self.match(/^(.*\/)src\/main\.js(?:\?.*)?$/);
  return m ? m[1] : '';
})();

function load_script(src) {
  if (CHAIN_BASE && src.indexOf('://') === -1) {
    src = CHAIN_BASE + src;
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement('script');

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout loading script: ${src}`));
    }, LOAD_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      script.remove();
    }

    script.src = src.includes('?') ? src : `${src}?v=${CACHE_TAG}`;

    script.onload = () => {
      cleanup();
      resolve();
    };

    script.onerror = () => {
      cleanup();
      reject(new Error(`Failed to load script: ${src}`));
    };

    document.head.appendChild(script);
  });
}
//#endregion

//#region Payload Loader

function wait_ms(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function send_payload_to_elfldr(url, label) {
  const endpoint =
    'http://127.0.0.1:9021/?uri=' + encodeURIComponent(url);

  logger.info('');
  logger.info(`=== Loading ${label} ===`);
  logger.info(`via elfldr: ${url}`);

  const response = await fetch(endpoint, {
    method: 'GET',
    mode: 'cors',
    cache: 'no-store',
    credentials: 'omit'
  });

  if (!response.ok) {
    throw new Error(
      `${label}: elfldr returned HTTP ${response.status}`
    );
  }

  await response.text();

  logger.info(`${label}: request completed.`);
}

async function load_payloads() {
  const payloadBase =
    'https://raw.githubusercontent.com/StandVideo/PS5-14.00-14.42/refs/heads/HTML/payloads/';

  let base = payloadBase;

  // Local/LAN test server.
  try {
    if (
      /^https?:$/.test(location.protocol) &&
      /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)
    ) {
      base = location.origin + '/payloads/';
    }
  } catch (e) {}

  const payloads = [
    {
      name: 'Kstuff',
      file: 'kstuff-14xx.elf'
    },
    {
      name: 'ShadowMountPlus',
      file: 'shadowmountplus-14.xx.elf'
    },
    {
      name: 'NexHEN',
      file: 'nexHEN-PS5.elf'
    },
    {
      name: 'Payload Manager v0.6.6',
      file: 'pldmgr_v0.6.6.elf'
    }
  ];

  for (let i = 0; i < payloads.length; i++) {
    const payload = payloads[i];
    const url = base + payload.file;

    logger.info(
      `Payload ${i + 1}/${payloads.length}: ${payload.name}`
    );

    await send_payload_to_elfldr(url, payload.name);

    if (i < payloads.length - 1) {
      logger.info('Waiting before next payload...');
      await wait_ms(2000);
    }
  }

  logger.info('');
  logger.info('=== All payload requests completed ===');
}

//#endregion

//#region Bootstrap
async function main() {
  await load_script('src/core.js');
  logger.init();
  mark_time('main: start');

  version.init();

  await load_script('src/firmware/supported.js');

  if (version.console !== 5) {
    throw new Error(`Unsupported console ${version.console}`);
  }

  // Autodetect firmware.
  const fw_supported =
    typeof SUPPORTED_FIRMWARES !== 'undefined' &&
    SUPPORTED_FIRMWARES.indexOf(FW_VERSION) !== -1;

  show_firmware(FW_VERSION, fw_supported);

  if (!fw_supported) {
    const list =
      typeof SUPPORTED_FIRMWARES !== 'undefined'
        ? SUPPORTED_FIRMWARES.join(', ')
        : '(none)';

    logger.info(`Firmware ${FW_VERSION} is not supported by Stand.`);
    logger.info(`Supported firmwares: ${list}.`);

    set_status('Unsupported firmware');
    return;
  }

  logger.info(`Detected PS5 firmware ${FW_VERSION} — supported.`);

  await load_script(`src/firmware/offsets/${FW_VERSION}.js`);

  if (
    typeof OFFSETS === 'undefined' ||
    OFFSETS.firmware !== FW_VERSION
  ) {
    throw new Error(`Offsets do not match firmware ${FW_VERSION}`);
  }

  if (OFFSETS.calibrated === false) {
    logger.info(`offsets: placeholder values for ${FW_VERSION}`);
  }

  await load_script(`src/firmware/calibration/${FW_VERSION}.js`);

  if (
    typeof GEOMETRY === 'undefined' ||
    GEOMETRY.firmware !== FW_VERSION
  ) {
    throw new Error(`Calibration does not match firmware ${FW_VERSION}`);
  }

  if (!GEOMETRY.calibrated) {
    logger.info(`geometry: placeholder values for ${FW_VERSION}`);
  }

  await load_script('src/firmware/impl.js');
  await load_script('src/webkit/arw.js');

  const bootScript =
    /(?:\?|&)(?:full|debug|slow)=1\b/.test(window.location.search)
      ? 'src/native/boot.original.js'
      : 'src/native/boot.fast.js';

  await load_script(bootScript);
  await load_script('src/native/rop.js');
  await load_script('src/native/call.js');
  await load_script('src/native/arena.js');
  await load_script('src/userland.js');
  await load_script('src/webkit/fontranges-entry.js');

  mark_time('main: scripts loaded');

  const result = await fontranges_main();

  mark_time('main: chain returned');

  if (!result.ok) {
    logger.error(`verdict: ${result.verdict}`);
    return;
  }

  show_success();
  logger.info(`pid = ${result.verdict}`);

  // Chain is done and elfldr should be listening on port 9021.
  try {
    if (/(?:\?|&)nopld=1\b/.test(window.location.search)) {
      logger.info(
        'Payload autoload skipped (?nopld=1) — console stays on this page.'
      );
      return;
    }

    const delayMatch =
      /(?:\?|&)plddelay=(\d+)\b/.exec(window.location.search);

    const initialDelay = delayMatch
      ? Math.max(0, Math.min(60000, Number(delayMatch[1])))
      : 500;

    logger.info('');
    logger.info('=== Jailbreak complete ===');
    logger.info('Starting payload sequence...');

    await wait_ms(initialDelay);

    await load_payloads();

  } catch (e) {
    logger.error(
      `Payload autoload: ${(e && e.message) || e}`
    );
  }
}
//#endregion

//#region Firmware UI

function show_firmware(fw, supported) {
  try {
    const el = document.getElementById('fw-detect');

    if (!el) return;

    el.textContent =
      `PS5 firmware ${fw} — ${supported ? 'supported' : 'not supported'}`;

    el.classList.remove('fw-ok', 'fw-bad');
    el.classList.add(supported ? 'fw-ok' : 'fw-bad');
    el.hidden = false;

  } catch (ignore) {}
}

function set_status(text) {
  try {
    const t = document.getElementById('status-text');

    if (t) {
      t.textContent = text;
    }
  } catch (ignore) {}
}

function show_success() {
  try {
    const el = document.getElementById('success-banner');

    if (el) {
      el.textContent =
        'Jailbreak complete! Stand rode the wave all the way in — your PS5 is yours now. Go have some fun.';

      el.hidden = false;
    }

    set_status('Jailbroken');

  } catch (ignore) {}
}

//#endregion

main().catch((error) =>
  logger.error((error && error.stack) || error)
);