const { createHmac, randomBytes } = require("node:crypto");

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function encodeBase32(buffer) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += alphabet[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(value) {
  let bits = 0;
  let current = 0;
  const bytes = [];
  for (const character of value.replace(/=+$/g, "").toUpperCase()) {
    const index = alphabet.indexOf(character);
    if (index < 0) throw new Error("Invalid base32 secret");
    current = (current << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((current >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function tokenAt(secret, epoch = Date.now(), period = 30, digits = 6) {
  const counter = BigInt(Math.floor(epoch / 1000 / period));
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(counter);
  const digest = createHmac("sha1", decodeBase32(secret)).update(bytes).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary =
    ((digest[offset] & 127) << 24) |
    ((digest[offset + 1] & 255) << 16) |
    ((digest[offset + 2] & 255) << 8) |
    (digest[offset + 3] & 255);
  return String(binary % 10 ** digits).padStart(digits, "0");
}

function generateSecret(options = {}) {
  return encodeBase32(randomBytes(options.length ?? 20));
}

function generateURI(options) {
  const label = encodeURIComponent(`${options.issuer}:${options.label}`);
  return `otpauth://totp/${label}?secret=${options.secret}&issuer=${encodeURIComponent(options.issuer)}`;
}

async function generate(options) {
  return tokenAt(options.secret);
}

async function verify(options) {
  const currentTimeStep = Math.floor(
    Date.now() / 1000 / (options.period ?? 30)
  );
  const tolerance = Math.max(
    0,
    Math.ceil((options.epochTolerance ?? 0) / (options.period ?? 30))
  );
  for (let delta = -tolerance; delta <= tolerance; delta += 1) {
    const epoch = Date.now() + delta * (options.period ?? 30) * 1000;
    if (tokenAt(options.secret, epoch, options.period, options.digits) === options.token) {
      const timeStep = currentTimeStep + delta;
      if (
        options.afterTimeStep !== undefined &&
        timeStep <= options.afterTimeStep
      ) {
        return { valid: false };
      }
      return { valid: true, delta, timeStep };
    }
  }
  return { valid: false };
}

module.exports = { generate, generateSecret, generateURI, verify };
