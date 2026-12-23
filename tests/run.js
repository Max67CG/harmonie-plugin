// Führt tests/theory.html ohne Browser aus (für GitHub Actions).
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const out = {};
const ctx = vm.createContext({ document: { getElementById: () => out } });
vm.runInContext(read('../ui/theory.js'), ctx);
vm.runInContext(read('theory.html').match(/<script>([\s\S]*?)<\/script>/)[1], ctx);
console.log(out.textContent);
process.exit(/FEHLER/.test(out.textContent) || !/Tests bestanden/.test(out.textContent) ? 1 : 0);
