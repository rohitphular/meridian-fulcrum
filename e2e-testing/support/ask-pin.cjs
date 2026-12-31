// Asks for the PIN in the terminal without showing it. It is answered to the caller and written nowhere.
'use strict';

function askPin() {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) return Promise.reject(new Error('the live run asks for your PIN: start it in a terminal window'));
  stdout.write('Your PIN (not shown): ');
  return new Promise((resolve, reject) => {
    let typed = '';
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    const end = () => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', read); stdout.write('\n'); };
    const read = chunk => {
      for (const key of chunk) {
        if (key === '\u0003') { end(); reject(new Error('stopped')); return; }
        if (key === '\r' || key === '\n') { end(); if (typed === '') reject(new Error('no PIN was typed')); else resolve(typed); return; }
        if (key === '\u007f' || key === '\b') typed = typed.slice(0, -1); else typed += key;
      }
    };
    stdin.on('data', read);
  });
}

module.exports = { askPin };
