import readline from 'node:readline';

const counts = new Map();
let lineNumber = 0;
for await (const line of readline.createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  lineNumber++;
  if (!line.trim()) continue;
  let value;
  try {
    value = JSON.parse(line);
    if (value === null || typeof value.level !== 'string') throw new Error('Invalid level');
  } catch {
    console.error(`Invalid input on line ${lineNumber}`);
    process.exitCode = 2;
    break;
  }
  counts.set(value.level, (counts.get(value.level) ?? 0) + 1);
}
if (!process.exitCode) console.log(JSON.stringify(Object.fromEntries(counts)));
