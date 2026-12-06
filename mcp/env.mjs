// Provider keys for the local RulerIQ MCP bridge. Zero dependencies.
//
// The bridge reads a .env file the user wrote (never prints it, never copies it anywhere) and turns
// the key values into the same request headers the hosted RulerIQ MCP already accepts:
//   X-OpenAI-Key, X-Anthropic-Key, X-Gemini-Key, X-Perplexity-Key, X-OpenRouter-Key
//
// The standard OpenAI/Anthropic/... names are what ask.mjs already uses, so one .env powers both the
// skill and the bridge. RULERIQ_* names win when both are set: the web app's install snippets use
// them so a dedicated, spend-limited key can differ from the one in the user's shell.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Header each provider key becomes. Order is the order shown in the startup line. */
export const PROVIDER_KEYS = [
  { header: "X-OpenAI-Key", names: ["RULERIQ_OPENAI_KEY", "OPENAI_API_KEY"], label: "OpenAI" },
  { header: "X-Anthropic-Key", names: ["RULERIQ_ANTHROPIC_KEY", "ANTHROPIC_API_KEY"], label: "Anthropic" },
  { header: "X-Gemini-Key", names: ["RULERIQ_GEMINI_KEY", "GEMINI_API_KEY"], label: "Gemini" },
  { header: "X-Perplexity-Key", names: ["RULERIQ_PERPLEXITY_KEY", "PERPLEXITY_API_KEY"], label: "Perplexity" },
  { header: "X-OpenRouter-Key", names: ["RULERIQ_OPENROUTER_KEY", "OPENROUTER_API_KEY"], label: "OpenRouter" },
];

/**
 * Parse the subset of .env syntax people actually write: comments, blank lines, `export KEY=value`,
 * single or double quotes, inline `# comments` after unquoted values, and \n / \t / \" / \\ escapes in
 * double quotes. Unknown lines are ignored rather than throwing, so one stray line cannot stop the audit.
 */
export function parseEnv(text) {
  const out = {};
  const source = String(text ?? "").replace(/^\uFEFF/, "");
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rest] = match;
    let value = rest;
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value
        .slice(1, -1)
        .replace(/\\([nrt"\\])/g, (_, c) => ({ n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" })[c]);
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    out[key] = value;
  }
  return out;
}

/** Read a .env file into an object. Throws only a path-based error; contents are never echoed. */
export function readEnvFile(file) {
  return parseEnv(fs.readFileSync(file, "utf8"));
}

/**
 * Where the bridge looks for .env, in order:
 *   1. --env-file (handled by the caller)
 *   2. RULERIQ_ENV_FILE
 *   3. CLAUDE_PROJECT_DIR/.env (Claude Code sets this for the project)
 *   4. ./.env (the audit's working directory)
 *   5. ~/.ruleriq/.env
 *   6. ~/.config/ruleriq/.env
 */
export function envFileCandidates({ env = process.env, cwd = process.cwd(), home = os.homedir() } = {}) {
  const paths = [];
  if (env.RULERIQ_ENV_FILE) paths.push(path.resolve(cwd, env.RULERIQ_ENV_FILE));
  if (env.CLAUDE_PROJECT_DIR) paths.push(path.join(env.CLAUDE_PROJECT_DIR, ".env"));
  paths.push(path.join(cwd, ".env"));
  paths.push(path.join(home, ".ruleriq", ".env"));
  paths.push(path.join(home, ".config", "ruleriq", ".env"));
  return [...new Set(paths)];
}

/** The first candidate that exists, or null. */
export function findEnvFile(opts) {
  return envFileCandidates(opts).find((file) => fs.existsSync(file)) ?? null;
}

/**
 * The headers to send. Values come from the process environment first, then the .env file, so an
 * explicit shell export wins. Returns labels (never values) for the one startup line on stderr.
 *
 * The file's other variables are deliberately not merged into process.env: a RULERIQ_MCP_URL in a
 * project .env must not be able to redirect keys to another host.
 */
export function providerHeaders(env, fileEnv = {}) {
  const headers = {};
  const found = [];
  for (const provider of PROVIDER_KEYS) {
    const value = provider.names
      .map((name) => env[name] ?? fileEnv[name])
      .find((candidate) => typeof candidate === "string" && candidate.trim());
    if (!value) continue;
    headers[provider.header] = value.trim();
    found.push(provider.label);
  }
  return { headers, found };
}
