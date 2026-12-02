// Rules for identifying credential-like text before chat submission.
const rules = {
  "strong": [
    {
      "id": "password_value",
      "pattern": "\\b(?:password|passwd|passwrd|pwd|passcode|passkey|pass\\s+word)\\b\\s*(?:is|was|=|:|-|->)?\\s*[\"'`]?([^\\s\"'`,;]{3,})"
    },
    {
      "id": "pass_value",
      "pattern": "\\bpass\\b\\s*(?:is|=|:)\\s*[\"'`]?([^\\s\"'`,;]{3,})"
    },
    {
      "id": "pin_value",
      "pattern": "\\bpin(?:\\s*code)?\\b\\s*(?:is|=|:)?\\s*(\\d{4,8})\\b"
    },
    {
      "id": "credentials_value",
      "pattern": "\\bcredentials?\\b\\s*(?:are|is|=|:)\\s*[\"'`]?([^\\s\"'`,;]{3,})"
    },
    {
      "id": "user_slash_password",
      "pattern": "\\b(?:admin|administrator|root|user|operator|guest|service|supervisor|installer|default)(?:\\s*/\\s*|:)([^\\s/:]{3,})"
    },
    {
      "id": "rtsp_url",
      "pattern": "\\brtsps?://\\S+"
    }
  ],
  "address": [
    {
      "id": "ipv4",
      "pattern": "(?<![\\w.])(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?::\\d{1,5})?(?![\\w.])"
    },
    {
      "id": "host_with_port",
      "pattern": "\\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+:\\d{2,5}\\b"
    },
    {
      "id": "labelled_host",
      "pattern": "\\b(?:ip|ip\\s+address|host|hostname|address|ddns|domain)\\b\\s*(?:is|=|:|-)?\\s*([a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.[a-z]{2,})\\b"
    },
    {
      "id": "ddns_host",
      "pattern": "\\b[a-z0-9.-]*(?:ddns|dyndns|no-ip|hik-connect|dahuaddns|myqnapcloud|duckdns)[a-z0-9.-]*\\.[a-z]{2,}\\b"
    }
  ],
  "user": [
    {
      "id": "user_value",
      "pattern": "\\b(?:user\\s*name|username|user\\s*id|userid|login\\s*id|login|uname|usr)\\b\\s*(?:is|=|:|-)?\\s*[\"'`]?([^\\s\"'`,;]{2,})|\\buser\\b\\s*(?:is|=|:)\\s*[\"'`]?([^\\s\"'`,;]{2,})"
    }
  ],
  "secrets": [
    {
      "id": "api_key_value",
      "pattern": "\\b(?:api[\\s_-]?key|access[\\s_-]?key|secret[\\s_-]?key|client[\\s_-]?secret|auth[\\s_-]?token|access[\\s_-]?token|refresh[\\s_-]?token|bearer[\\s_-]?token|token|secret)\\b\\s*(?:is|=|:|-)\\s*[\"'`]?([^\\s\"'`,;]{8,})"
    },
    {
      "id": "otp_value",
      "pattern": "\\b(?:otp|one[\\s-]?time\\s+(?:password|passcode|code|pin)|verification\\s+code|security\\s+code|2fa\\s+code|mfa\\s+code)\\b\\s*(?:is|=|:|-)?\\s*(\\d{4,8})\\b"
    },
    {
      "id": "jwt",
      "pattern": "\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}"
    },
    {
      "id": "google_api_key",
      "pattern": "\\bAIza[0-9A-Za-z_-]{30,}"
    },
    {
      "id": "private_key",
      "pattern": "-----BEGIN [A-Z ]*PRIVATE KEY-----"
    }
  ],
  "nvr_words": "\\b(?:nvr|nvrs|dvr|dvrs|network\\s+(?:video\\s+)?recorders?|recorders?|hikvision|hik|dahua|cp\\s*plus|cpplus|prama|tiandy|securus|hanwha|honeywell|onvif|ipc)\\b",
  "add_verbs": "\\b(?:add|adding|connect|connecting|register|registering|onboard|link|integrate|configure|set\\s*up|setup|attach|install|pair)\\b",
  "email": "[^\\s@<>\"'`]+@[a-z0-9.-]+\\.[a-z]{2,}",
  "account_words": "\\b(?:dashboard|videoraiq|video\\s*raiq|account|accounts|portal|website|web\\s*site|web\\s*app|app|application|e-?mail|mail|gmail|outlook|yahoo|bank|banking|upi|atm|card|wifi|wi-fi|laptop|computer|pc|windows|mobile|phone|sim|my\\s+login|sign[\\s-]?in)\\b",
  "account_rules": [
    "password_value",
    "pass_value",
    "pin_value",
    "credentials_value"
  ],
  "stopwords": [
    "a",
    "about",
    "account",
    "accounts",
    "again",
    "also",
    "an",
    "and",
    "are",
    "at",
    "be",
    "been",
    "being",
    "box",
    "but",
    "button",
    "by",
    "can",
    "change",
    "changed",
    "changing",
    "correct",
    "could",
    "dashboard",
    "details",
    "detail",
    "dialog",
    "did",
    "do",
    "does",
    "error",
    "errors",
    "expired",
    "expiry",
    "fail",
    "failed",
    "failing",
    "field",
    "fields",
    "for",
    "forgot",
    "forget",
    "forgotten",
    "format",
    "from",
    "guide",
    "guides",
    "had",
    "has",
    "have",
    "help",
    "her",
    "here",
    "him",
    "hint",
    "how",
    "if",
    "in",
    "incorrect",
    "info",
    "information",
    "into",
    "is",
    "issue",
    "issues",
    "it",
    "its",
    "just",
    "length",
    "link",
    "links",
    "manager",
    "may",
    "me",
    "might",
    "missing",
    "more",
    "must",
    "my",
    "needed",
    "not",
    "now",
    "of",
    "on",
    "only",
    "open",
    "opening",
    "option",
    "options",
    "or",
    "our",
    "page",
    "pages",
    "panel",
    "please",
    "policy",
    "policies",
    "popup",
    "problem",
    "problems",
    "process",
    "prompt",
    "protected",
    "protection",
    "recovery",
    "required",
    "reset",
    "same",
    "saved",
    "screen",
    "screenshot",
    "screenshots",
    "secure",
    "set",
    "setting",
    "settings",
    "shall",
    "should",
    "so",
    "step",
    "steps",
    "still",
    "stored",
    "strong",
    "than",
    "that",
    "the",
    "their",
    "them",
    "then",
    "there",
    "these",
    "this",
    "those",
    "through",
    "to",
    "too",
    "update",
    "updated",
    "us",
    "user",
    "users",
    "using",
    "very",
    "via",
    "was",
    "weak",
    "what",
    "when",
    "where",
    "which",
    "who",
    "why",
    "will",
    "with",
    "without",
    "work",
    "working",
    "would",
    "wrong",
    "yet",
    "you",
    "your"
  ]
};

const edges = /^[?.!,:;()[\]{}"'\x60]+|[?.!,:;()[\]{}"'\x60]+$/g;
const compile = (rows) => rows.map(({ id, pattern }) => [id, new RegExp(pattern, 'gi')]);
const strong = compile(rules.strong);
const address = compile(rules.address);
const user = compile(rules.user);
const secrets = compile(rules.secrets);
const nvrWords = new RegExp(rules.nvr_words, 'i');
const addVerbs = new RegExp(rules.add_verbs, 'i');
const email = new RegExp(rules.email, 'gi');
const accountWords = new RegExp(rules.account_words, 'i');
const accountRules = new Set(rules.account_rules);
const stopwords = new Set(rules.stopwords.map((word) => word.toLowerCase()));

function firstMatch(patterns, text) {
  for (const [id, pattern] of patterns) {
    for (const match of text.matchAll(pattern)) {
      const values = match.slice(1).filter((value) => value !== undefined);
      if (!values.length || values.some((value) => {
        const word = value.replace(edges, '').toLowerCase();
        return word && !stopwords.has(word);
      })) return id;
    }
  }
  return null;
}

export function credentialKind(text) {
  if (!text.trim()) return null;
  // Explicit account secrets take priority even if a pasted message also contains a recorder URL.
  if (firstMatch(secrets, text)) return 'account';
  const plain = text.replace(email, ' ');
  const nvr = nvrWords.test(plain);
  const host = firstMatch(address, plain);
  const rule = firstMatch(strong, text);
  if (rule) {
    if (accountRules.has(rule) && accountWords.test(plain) && !nvr && !host) return 'account';
    return 'nvr';
  }
  const login = firstMatch(user, plain);
  return (host && (nvr || login || addVerbs.test(plain))) || (nvr && login) ? 'nvr' : null;
}
