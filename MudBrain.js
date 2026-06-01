import net from 'net';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadConfig() {
  const paths = [
    path.join(__dirname, 'config.json'),
    path.join(__dirname, 'config.default.json'),
  ];
  for (const p of paths) {
    try {
      return JSON.parse(fs.readFileSync(p, 'utf-8'));
    } catch {}
  }
  console.error('Missing config.json (copy config.default.json to config.json and configure)');
  process.exit(1);
}

const config = loadConfig();

if (!config.ApiKey || config.ApiKey === '...') {
  console.error('Set ApiKey in config.json');
  process.exit(1);
}

const IAC = 0xFF;
const WILL = 0xFB;
const WONT = 0xFC;
const DO = 0xFD;
const DONT = 0xFE;
const SB = 0xFA;
const SE = 0xF0;

function stripTelnet(buf) {
  const out = [];
  let i = 0;
  while (i < buf.length) {
    if (buf[i] === IAC) {
      if (i + 1 >= buf.length) break;
      const cmd = buf[i + 1];
      if (cmd === SB) {
        const end = buf.indexOf(IAC, i + 2);
        if (end === -1 || buf[end + 1] !== SE) break;
        i = end + 2;
      } else {
        i += cmd === WILL || cmd === WONT || cmd === DO || cmd === DONT ? 3 : 2;
      }
    } else {
      out.push(buf[i]);
      i++;
    }
  }
  return Buffer.from(out);
}

function stripMarkdown(text) {
  return text.replace(/```(?:\w+)?\n?([\s\S]*?)```/g, '$1').replace(/`([^`]+)`/g, '$1').trim();
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('AI request timed out')), ms)),
  ]);
}

const systemPrompt = [
  'You are an AI playing a text-based MUD (Multi-User Dungeon). Your task is to interact with the game world by sending commands.',
  '',
  'You will receive game state updates in sections:',
  '- [Events while you were thinking]: Things that happened while your API request was in flight. You did not see these before.',
  '- [World state after your last command]: The result of your previous action and current room state.',
  'Pay attention to what happened while you were thinking so you can react appropriately.',
  '',
  'You MUST respond with ONLY valid JSON. No markdown, no code fences, no extra text. Your entire response must be parseable as JSON in exactly this format:',
  '{\n  "Message": "the exact command to send or quoted speech",\n  "WaitTime": 5.0,\n  "Reasoning": "Brief explanation of your thought process"\n}',
  '',
  'Rules:',
  '- Message: The exact command or text to send. To speak use: say Hello there',
  '- WaitTime: Seconds to wait before your next action (between ' + config.MinRequestTime + ' and ' + config.MaxRequestTime + ')',
  '- Reasoning: A short note explaining your reasoning (visible to the developer)',
  '',
  config.prompt,
].join('\n');

const messages = [
  { role: 'system', content: systemPrompt },
];

const MAX_HISTORY_TURNS = 15;

function trimHistory() {
  const systemIdx = messages.findIndex(m => m.role === 'system');
  const system = systemIdx !== -1 ? messages.splice(systemIdx, 1)[0] : null;
  const turnCount = Math.floor(messages.length / 2);
  if (turnCount > MAX_HISTORY_TURNS) {
    const toRemove = (turnCount - MAX_HISTORY_TURNS) * 2;
    messages.splice(0, toRemove);
  }
  if (system) messages.unshift(system);
}

function tryParseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {}
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      return JSON.parse(jsonMatch[0]);
    } catch {}
  }
  return null;
}

async function callAI(userInput) {
  const turnStart = messages.length;
  messages.push({ role: 'user', content: userInput });

  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await withTimeout(
        fetch(`${config.ApiBaseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${config.ApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ model: config.Model, messages }),
        }),
        120000,
      );

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        throw new Error(`API error ${response.status}: ${errText}`);
      }

      const data = await response.json();
      const text = stripMarkdown(data.choices[0].message.content);
      messages.push({ role: 'assistant', content: text });

      const parsed = tryParseJSON(text);
      if (parsed) {
        trimHistory();
        return parsed;
      }

      if (attempt === 0) {
        messages.push({
          role: 'user',
          content: [
            '[Format Error]',
            'Your response could not be parsed as valid JSON.',
            'Received: ' + text.slice(0, 200),
            '',
            'Respond with ONLY valid JSON in this exact format:',
            '{"Message": "...", "WaitTime": 5.0, "Reasoning": "..."}',
            '',
            'Fix the format and respond again with ONLY valid JSON. No markdown, no code fences, no extra text.',
          ].join('\n'),
        });
      }
    }

    throw new Error('No JSON found in AI response');
  } catch (err) {
    messages.splice(turnStart);
    throw err;
  }
}

let client;
let mudBuffer = '';
let pendingOutput = '';
let lastCommand = '';
let aiBusy = false;
let waitingForAI = false;

async function aiLoop() {
  if (aiBusy) return;
  aiBusy = true;

  try {
    const parts = [];
    if (pendingOutput.trim()) {
      parts.push('[Events while you were thinking:]\n' + pendingOutput.trim());
    }
    if (mudBuffer.trim()) {
      parts.push('[World state after your last command "' + lastCommand + '":]\n' + mudBuffer.trim());
    }
    const input = parts.join('\n\n') || '[No new output]';
    const missedCount = pendingOutput.trim() ? pendingOutput.trim().split('\n').length : 0;
    mudBuffer = '';
    pendingOutput = '';

    waitingForAI = true;
    console.log(`\n[AI Request] sending ${input.split('\n').length} line(s) to agent${missedCount > 0 ? ' (' + missedCount + ' missed while thinking)' : ''}...`);

    let parsed;
    const t0 = Date.now();
    try {
      parsed = await callAI(input);
      console.log(`[AI Response] received in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (err) {
      console.error(`\n[AI Error] ${err.message}`);
      waitingForAI = false;
      aiBusy = false;
      setTimeout(aiLoop, config.DefaultRequestTime * 1000);
      return;
    }

    waitingForAI = false;

    const msg = (parsed.Message || 'look').trim();
    const reason = parsed.Reasoning || '';
    let wait = parsed.WaitTime !== undefined ? parsed.WaitTime : config.DefaultRequestTime;
    wait = Math.max(config.MinRequestTime, Math.min(config.MaxRequestTime, wait));

    console.log(`\n--- [AI] ${reason} ---`);
    console.log(`>>> ${msg}  (wait ${wait}s)`);

    if (msg) {
      lastCommand = msg;
      client.write(msg + '\n');
    }

    aiBusy = false;
    setTimeout(aiLoop, wait * 1000);
  } catch (err) {
    console.error(`\n[Loop Error] ${err.message}`);
    aiBusy = false;
    waitingForAI = false;
    setTimeout(aiLoop, config.DefaultRequestTime * 1000);
  }
}

console.log(`Connecting to ${config.MudServer}:${config.MudPort}...`);
client = net.createConnection({ host: config.MudServer, port: config.MudPort }, () => {
  console.log('Connected.\n');
  setTimeout(aiLoop, 2000);
});

client.on('data', (raw) => {
  const clean = stripTelnet(raw);
  const text = clean.toString('utf-8');
  process.stdout.write(text);

  if (waitingForAI) {
    pendingOutput += text;
  } else {
    mudBuffer += text;
  }
});

client.on('close', () => {
  console.log('\n[Disconnected]');
  process.exit(0);
});

client.on('error', (err) => {
  console.error(`\n[Connection Error] ${err.message || err.code || err}`);
  process.exit(1);
});

process.on('SIGINT', () => {
  console.log('\nShutting down...');
  if (client) client.end();
  process.exit(0);
});
