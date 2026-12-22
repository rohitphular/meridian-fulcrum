// Committed file. There is one backend: the same /exec URL is used whether the
// page is opened on this computer or from GitHub Pages. Never put secrets here.
// SCRIPT_URL is the `script_url` value from cicd/envs.json.
// LOCAL_API_URL is the local job behind Sync now (`make serve` in
// codebase/ledger/jobs; the same address is in jobs/core/config.py). It is set
// only when the page itself is opened on this computer: the page on GitHub
// Pages never calls it.
window.CONFIG = (() => {
  const host = location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return {
    SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbz21kZuwPCTVWKmLcUmogk2ZECYAL4Jibc8Dfs8dZmdUc-HSzqVLvqJPcpc6AhzUOWJUg/exec',
    IS_LOCAL: isLocal,
    LOCAL_API_URL: isLocal ? 'http://127.0.0.1:8003' : '',
  };
})();
