#!/usr/bin/env node
/**
 * Daily live updater for Tivrin/awesome-direct-career-portals
 * Pulls 500+ top Global, Remote, Gulf (GCC), and India/APAC employers' direct career portals
 * straight from Tivrin's live verified employer directory (https://tivrin.com/companies)
 * and live RSS JSON feeds (https://tivrin.com/feeds/rss/[topic].json).
 *
 * Classifies ATS platforms (Workday, Greenhouse, Lever, Ashby, SmartRecruiters,
 * SuccessFactors, Oracle/Taleo, iCIMS, Eightfold, Darwinbox, Custom Portal),
 * tracks live open role counts and stated-pay flags, and regenerates
 * README.md, data/portals.json, and data/portals.csv.
 *
 * Zero external dependencies — runs on Node 20+.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const USER_AGENT = "TivrinCareerPortalsBot/1.0 (+https://github.com/Tivrin/awesome-direct-career-portals)";
const MIN_PORTALS = Number(process.env.MIN_PORTALS || 500);
const MAX_PORTALS = Number(process.env.MAX_PORTALS || 560);
const CONCURRENCY = Number(process.env.CONCURRENCY || 2);
const REQUEST_GAP_MS = Number(process.env.REQUEST_GAP_MS || 120);

const JUNK_EMPLOYER_RE =
  /^(confidential|anonymous|unknown|n\/a|none|hiring for|client of|leading\s|reputed\s|candidate experience|hr[\s\-–]+talent|talent acquisition|career\s*portal|career\s*site|apply\s*now|home\s*\||jobs?\s+at|svetness|worldwide$|sandbox|demo\.)|\b(recruitment agency|placement services?|manpower|staffing solutions?|quess|teamlease|adecco|randstad|kelly services|alliance recruitment|abc consultants|michael page|robert half|robert walters|hays|korn ferry|20four7va|careerjet|shine\.com|naukri|apna|ewor|jobgether|workers town|jobbasket|welo global|dataannotation|outlier\.ai|remotasks|telus international ai|adeeba|crazywhiz|endeavor it|weblee|gratitude|gst)\b/i;

const BLOCKED_PORTAL_HOST_RE =
  /(^|\.)(naukri\.com|indeed\.com|linkedin\.com|monster\.com|foundit\.in|shine\.com|apna\.co|workindia\.in|timesjobs\.com|iimjobs\.com|hirist\.tech|instahyre\.com|cutshort\.io|wellfound\.com|glassdoor\.com|internshala\.com|adzuna\.|careerjet\.|jooble\.|tivrin\.com|highlisted\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|youtube\.com|wikipedia\.org|quess|teamlease|adecco|randstad|jobgether|workers-town|agency)\b/i;

const GLOBAL_ATS_RE = /^(Workday|Greenhouse|Lever|Ashby|SmartRecruiters|Eightfold|Phenom|Workable|BambooHR)$/;

const SEED_QUERIES = [
  "anthropic", "openai", "stripe", "cloudflare", "databricks", "figma", "notion",
  "vercel", "gitlab", "atlassian", "airbnb", "uber", "netflix", "spotify", "shopify",
  "snowflake", "coinbase", "plaid", "revolut", "wise", "checkout", "deel", "rippling",
  "canonical", "automattic", "zapier", "hubspot", "okta", "twilio", "datadog",
  "crowdstrike", "palantir", "mongodb", "elastic", "confluent", "hashicorp", "reddit",
  "discord", "roblox", "pinterest", "dropbox", "zendesk", "brex", "ramp", "block",
  "affirm", "chime", "robinhood", "scale", "cohere", "mistral", "huggingface",
  "nvidia", "google", "microsoft", "meta", "amazon", "apple", "salesforce", "oracle",
  "sap", "cisco", "adobe", "intuit", "servicenow", "workday", "ibm", "dell", "intel",
  "amd", "qualcomm", "broadcom", "arm", "samsung", "sony", "booking", "klarna",
  "adyen", "grab", "bytedance", "tiktok", "emirates", "etihad", "careem", "talabat",
  "noon", "emaar", "majid", "adnoc", "mubadala", "dp world", "g42", "aramco", "neom",
  "qatar airways", "aldar", "chalhoub", "landmark", "alshaya", "lulu", "aster",
  "goldman sachs", "morgan stanley", "jpmorgan", "blackrock", "citadel", "barclays",
  "hsbc", "standard chartered", "citi", "ubs", "deutsche bank", "visa", "mastercard",
  "american express", "paypal", "dbs", "mckinsey", "bcg", "bain", "deloitte", "pwc",
  "ey", "kpmg", "accenture", "capgemini", "cognizant", "wipro", "hcltech",
  "siemens", "bosch", "philips", "shell", "unilever", "nestle", "pfizer", "novartis",
  "roche", "astrazeneca", "abbott", "merck", "honeywell", "schneider", "airbus",
  "boeing", "ge", "abb", "marriott", "hyatt", "hilton", "samsara", "spacex",
  "razorpay", "zerodha", "swiggy", "zomato", "flipkart", "phonepe", "cred", "meesho",
  "groww", "postman", "freshworks", "zoho", "browserstack", "chargebee", "myntra",
  "nykaa", "lenskart", "urban company", "hdfc", "icici", "kotak", "bajaj", "axis bank",
  "reliance", "larsen", "mahindra", "airtel"
];

function decodeHtml(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanCompanyName(raw) {
  let s = decodeHtml(raw)
    .replace(/^[A-Z]{1,5}\-?\d{3,6}\s+/, "") // Strip Workday legal-entity prefixes like RE1055 / M-264680
    .replace(/_/g, " ")
    .replace(/\s*\(Production\)$/i, "")
    .replace(/\s+-\s+DBU$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > 46) {
    s = s.replace(/\s+(Private Limited|Pvt\.?\s*Ltd\.?|Limited|Inc\.?|LLC|LLP|Corporation|Corp\.?|Pte\.?\s*Ltd\.?|SL|GmbH|Services)$/i, "").trim();
  }
  return s;
}

function normalizeKey(str) {
  return String(str || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function escapeMd(text) {
  return String(text || "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function escapeCsv(val) {
  const s = String(val ?? "");
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function detectAts(portalUrl) {
  let host = "";
  try {
    host = new URL(portalUrl).hostname.toLowerCase();
  } catch {
    return "Custom Portal";
  }
  if (/myworkdayjobs\.com|workday\.com/.test(host)) return "Workday";
  if (/greenhouse\.io/.test(host)) return "Greenhouse";
  if (/lever\.co/.test(host)) return "Lever";
  if (/ashbyhq\.com/.test(host)) return "Ashby";
  if (/smartrecruiters\.com/.test(host)) return "SmartRecruiters";
  if (/successfactors\.|sapsf\./.test(host)) return "SuccessFactors";
  if (/oraclecloud\.com|taleo\.net/.test(host)) return "Oracle / Taleo";
  if (/icims\.com/.test(host)) return "iCIMS";
  if (/darwinbox\./.test(host)) return "Darwinbox";
  if (/workable\.com/.test(host)) return "Workable";
  if (/bamboohr\.com/.test(host)) return "BambooHR";
  if (/eightfold\.ai/.test(host)) return "Eightfold";
  if (/phenompeople\.com|phenom\.com/.test(host)) return "Phenom";
  if (/jobvite\.com/.test(host)) return "Jobvite";
  if (/recruitee\.com|breezy\.hr|rippling|avature|jibe|brassring|ultipro|dayforce|paylocity|jazzhr/.test(host)) {
    return "Enterprise ATS";
  }
  return "Custom Portal";
}

function cleanPortalUrl(raw) {
  if (!raw || typeof raw !== "string") return null;
  let u = raw.trim().replace(/[\\]+$/g, "");
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  try {
    const parsed = new URL(u);
    if (!["http:", "https:"].includes(parsed.protocol)) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host.includes(".") || BLOCKED_PORTAL_HOST_RE.test(host)) return null;
    if (/greenhouse\.io\/agency$|ashbyhq\.com\/demo\./i.test(parsed.toString())) return null;
    for (const k of [...parsed.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref|source)/i.test(k)) parsed.searchParams.delete(k);
    }
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

async function fetchText(url, attempt = 1) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/json" },
      signal: AbortSignal.timeout(25000),
    });
    if (res.status === 429 || res.status >= 500) {
      if (attempt < 4) {
        await new Promise((r) => setTimeout(r, 1500 * attempt + Math.floor(Math.random() * 400)));
        return fetchText(url, attempt + 1);
      }
      return null;
    }
    if (!res.ok) return null;
    return await res.text();
  } catch {
    if (attempt < 4) {
      await new Promise((r) => setTimeout(r, 1200 * attempt + Math.floor(Math.random() * 400)));
      return fetchText(url, attempt + 1);
    }
    return null;
  }
}

async function mapConcurrent(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function extractSlugsFromDirectoryHtml(html) {
  if (!html) return [];
  const out = [];
  const re = /href="\/companies\/([a-z0-9-]+-\d+)"/g;
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}

function extractDirectoryStatsFromHtml(html) {
  const stats = new Map();
  if (!html) return stats;
  const cardRe = /href="\/companies\/([a-z0-9-]+-\d+)"([\s\S]{0,950}?)(?=<\/a>|$)/g;
  let m;
  while ((m = cardRe.exec(html))) {
    const slug = m[1];
    const block = m[2];
    const roleMatch = block.match(/<b[^>]*>([\d,]+)<\/b>\s*<span[^>]*>\s*open\s+role/i);
    const openRoles = roleMatch ? Number(roleMatch[1].replace(/,/g, "")) : 0;
    const hiringMatch = block.match(/Hiring in\s+([^<]+)</i);
    const hubsRaw = hiringMatch ? decodeHtml(hiringMatch[1]).replace(/\s*\+\d[\d,]*\s*$/, "").trim() : "";
    if (!stats.has(slug)) {
      stats.set(slug, {
        openRoles: Number.isFinite(openRoles) && openRoles > 0 ? openRoles : 0,
        hubs: hubsRaw && hubsRaw.length <= 44 ? hubsRaw : "",
      });
    }
  }
  return stats;
}

function extractHubs(html, descTag) {
  // Primary: look for the "Hiring in" tile directly rendered on CompanyPage
  const tileMatch = html.match(/Hiring in<\/[^>]+>\s*<[^>]+>([^<]+)</i);
  if (tileMatch) {
    const h = decodeHtml(tileMatch[1]);
    if (h && h.length <= 44) return h;
  }
  // Fallback: take the LAST " in <Cities> on Tivrin" segment (not the "in software engineering" field clause)
  const beforeTivrin = descTag.split(/\s+on\s+Tivrin/i)[0] || "";
  const lastInIdx = beforeTivrin.lastIndexOf(" in ");
  if (lastInIdx !== -1) {
    const loc = beforeTivrin.slice(lastInIdx + 4).trim();
    if (loc && !/software engineering|frontend|mobile|product manage|data science|finance|sales|operations|accounting|marketing|design|hr|legal|consulting|audit|teaching|healthcare|pharma|customer/i.test(loc)) {
      return loc.length > 36 ? loc.slice(0, 33).replace(/,\s*$/, "") + "…" : loc;
    }
  }
  return "Global / Multi-Hub";
}

function classifyRegion({ hubs, descTag, ats, name, isRemoteFeed, isGulfFeed, isGlobalFeed }) {
  const text = `${hubs} ${descTag} ${name}`.toLowerCase();
  if (isRemoteFeed || /\b(remote|worldwide|work from anywhere)\b/.test(text) || ["Ashby", "Lever"].includes(ats)) {
    if (isRemoteFeed || /\b(remote|worldwide)\b/.test(text) || ["Greenhouse", "Lever", "Ashby"].includes(ats)) {
      return "global-remote";
    }
  }
  if (isGulfFeed || /\b(dubai|abu dhabi|uae|united arab emirates|riyadh|jeddah|saudi|ksa|doha|qatar|bahrain|oman|muscat|kuwait|sharjah|neom|emirates|etihad|careem|talabat|noon|emaar|adnoc|mubadala|aramco|chalhoub|alshaya|aldar|majid al futtaim|dp world|aster dm|lulu)\b/.test(text)) {
    return "gulf-gcc";
  }
  if (isGlobalFeed || GLOBAL_ATS_RE.test(ats)) {
    return "global-ats";
  }
  return "enterprise-apac";
}

async function inspectCompany(slug, feedHints) {
  if (REQUEST_GAP_MS > 0) await new Promise((r) => setTimeout(r, REQUEST_GAP_MS));
  const url = `https://tivrin.com/companies/${slug}`;
  const html = await fetchText(url);
  if (!html) return null;

  const ldMatches = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  let rawName = null;
  let sameAs = null;
  let itemListCount = 0;
  for (const m of ldMatches) {
    try {
      const obj = JSON.parse(m[1]);
      if (obj["@type"] === "Organization") {
        rawName = obj.name || "";
        if (Array.isArray(obj.sameAs) && obj.sameAs.length > 0) sameAs = obj.sameAs[0];
        else if (typeof obj.sameAs === "string") sameAs = obj.sameAs;
      } else if (obj["@type"] === "ItemList") {
        itemListCount = Number(obj.numberOfItems || 0);
      }
    } catch {
      // ignore
    }
  }

  if (!rawName || !sameAs) return null;
  const orgName = cleanCompanyName(rawName);
  if (orgName.length < 2 || orgName.length > 56) return null;
  if (JUNK_EMPLOYER_RE.test(orgName) || JUNK_EMPLOYER_RE.test(rawName)) return null;
  if (/\bgst\b/i.test(orgName)) return null;

  const portalUrl = cleanPortalUrl(sameAs);
  if (!portalUrl) return null;

  const titleStr = decodeHtml(html.match(/<title>([^<]+)<\/title>/)?.[1] || "");
  let openRoles = 0;
  const roleCountMatch = titleStr.match(/:\s*([\d,]+)\s+Open\s+Roles?/i);
  if (roleCountMatch) openRoles = Number(roleCountMatch[1].replace(/,/g, ""));
  else {
    const descMatch = html.match(/is hiring for\s+([\d,]+)\s+roles?/i);
    if (descMatch) openRoles = Number(descMatch[1].replace(/,/g, ""));
    else if (itemListCount > 0) openRoles = itemListCount;
  }
  if (!Number.isFinite(openRoles) || openRoles < 1) return null;

  const descTag = decodeHtml(html.match(/<meta name="description" content="([^"]+)"/)?.[1] || "");
  const hubs = extractHubs(html, descTag);

  const hasStatedPay =
    /Pay a year on most of its posts|Pay on its posts:/i.test(html) ||
    /(?:USD|GBP|EUR|AED|SAR|SGD|\$|£|€|₹)\s?\d[\d.,]*\s*(?:k|K|L|LPA|\/yr|\/mo|a year|per year)/i.test(html);

  const ats = detectAts(portalUrl);
  const nKey = normalizeKey(orgName);
  const isRemoteFeed = feedHints.remote.has(nKey);
  const isGulfFeed = feedHints.gulf.has(nKey);
  const isGlobalFeed = feedHints.global.has(nKey);

  const region = classifyRegion({ hubs, descTag, ats, name: orgName, isRemoteFeed, isGulfFeed, isGlobalFeed });

  return {
    name: orgName,
    slug,
    ats,
    portal_url: portalUrl,
    portal_host: new URL(portalUrl).hostname.toLowerCase(),
    open_roles: openRoles,
    stated_pay: hasStatedPay,
    hubs: isRemoteFeed && !/remote/i.test(hubs) ? `${hubs} · Remote` : hubs,
    region,
    tivrin_url: url,
  };
}

function buildCsv(portals) {
  const header = ["category", "company", "ats_platform", "direct_career_portal", "open_roles", "stated_pay", "primary_hubs", "tivrin_apply_url"];
  const lines = [header.join(",")];
  for (const p of portals) {
    lines.push([
      p.region, p.name, p.ats, p.portal_url, p.open_roles,
      p.stated_pay ? "Yes" : "Direct", p.hubs, p.tivrin_url,
    ].map(escapeCsv).join(","));
  }
  return lines.join("\n") + "\n";
}

function buildReadme(portals, updatedIso) {
  const updatedHuman = new Date(updatedIso).toUTCString().replace("GMT", "UTC");
  const totalOpenRoles = portals.reduce((sum, p) => sum + p.open_roles, 0);
  const statedPayCount = portals.filter((p) => p.stated_pay).length;

  const atsMap = new Map();
  for (const p of portals) atsMap.set(p.ats, (atsMap.get(p.ats) || 0) + 1);
  const atsRows = [...atsMap.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([ats, cnt]) => `| **${escapeMd(ats)}** | **${cnt}** | ${((cnt / portals.length) * 100).toFixed(1)}% |`)
    .join("\n");

  const SECTIONS = [
    {
      id: "global-remote",
      title: "Global Remote, AI & Modern ATS Direct Portals (Greenhouse, Lever & Ashby)",
      anchor: "global-remote-ai--modern-ats-direct-portals-greenhouse-lever--ashby",
      blurb: "Remote-friendly, AI-native, and global high-growth employers running Greenhouse, Lever, Ashby, and distributed career portals.",
    },
    {
      id: "gulf-gcc",
      title: "UAE, Saudi Arabia & Gulf (GCC) Direct Career Portals",
      anchor: "uae-saudi-arabia--gulf-gcc-direct-career-portals",
      blurb: "Official direct career portals hiring across Dubai, Abu Dhabi, Riyadh, Doha, and the wider GCC.",
    },
    {
      id: "global-ats",
      title: "Global Enterprise ATS Career Portals (Workday, SmartRecruiters, Eightfold & Phenom)",
      anchor: "global-enterprise-ats-career-portals-workday-smartrecruiters-eightfold--phenom",
      blurb: "Fortune 500 technology, banking, finance, consulting, healthcare, and semiconductor employers running global Workday and enterprise ATS portals.",
    },
    {
      id: "enterprise-apac",
      title: "Global, APAC & India Direct Corporate Career Portals (Oracle/Taleo, iCIMS, SuccessFactors & Custom)",
      anchor: "global-apac--india-direct-corporate-career-portals-oracletaleo-icims-successfactors--custom",
      blurb: "High-volume verified direct employer career sites across engineering, product, banking, telecom, manufacturing, and enterprise services.",
    },
  ];

  const byRegion = new Map(SECTIONS.map((s) => [s.id, []]));
  for (const p of portals) (byRegion.get(p.region) || byRegion.get("enterprise-apac")).push(p);
  for (const list of byRegion.values()) {
    list.sort((a, b) => b.open_roles - a.open_roles || a.name.localeCompare(b.name));
  }

  const regionSummaryRows = SECTIONS.map((s) => {
    const list = byRegion.get(s.id) || [];
    const roles = list.reduce((acc, x) => acc + x.open_roles, 0);
    return `| [${s.title}](#${s.anchor}) | **${list.length}** | **${roles.toLocaleString("en-US")}** |`;
  }).join("\n");

  const sectionBlocks = SECTIONS.map((s) => {
    const list = byRegion.get(s.id) || [];
    if (!list.length) return "";
    const rows = list.map((p) => {
      const hostLabel = p.portal_host.replace(/^www\./, "");
      const payBadge = p.stated_pay ? "Stated Pay" : "Direct";
      return `| **${escapeMd(p.name)}** | \`${escapeMd(p.ats)}\` | [${escapeMd(hostLabel)}](${p.portal_url}) | **${p.open_roles.toLocaleString("en-US")}** | ${payBadge} | ${escapeMd(p.hubs)} | [1-Click Apply →](${p.tivrin_url}) |`;
    }).join("\n");

    return `## ${s.title}

> ${s.blurb}

| Company | ATS Platform | Direct Career Portal | Open Roles | Pay Info | Primary Hubs | Apply via Tivrin |
| :--- | :---: | :--- | :---: | :---: | :--- | :---: |
${rows}

<p align="right"><a href="#awesome-direct-career-portals-500-verified-employers">↑ Back to top</a></p>`;
  }).filter(Boolean).join("\n\n---\n\n");

  return `<div align="center">

<a href="https://tivrin.com/go/github">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tivrin/.github/main/profile/assets/tivrin-logo-white-2400.png" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/tivrin/.github/main/profile/assets/tivrin-logo-2400.png" />
    <img alt="Tivrin: AI Job Search & Hiring" src="https://raw.githubusercontent.com/tivrin/.github/main/profile/assets/tivrin-logo-on-ink-2400.png" width="220" />
  </picture>
</a>

# Awesome Direct Career Portals (500+ Verified Employers)

**Apply to any job in 1 click. Never fill out a career portal again.**

Daily auto-updated directory of **${portals.length} verified global, remote, Gulf (GCC), and India/APAC employers' direct career portals** (**Workday, Greenhouse, Lever, Ashby, SmartRecruiters, Eightfold, Oracle/Taleo, iCIMS & official corporate career sites**) representing **${totalOpenRoles.toLocaleString("en-US")}+ live open roles** — synced directly from [**Tivrin**](https://tivrin.com) (**500,000+ verified direct-employer roles across 34,000+ employers in 28 global markets**).

<p>
  <a href="https://github.com/Tivrin/awesome-direct-career-portals/actions/workflows/daily-update.yml"><img src="https://github.com/Tivrin/awesome-direct-career-portals/actions/workflows/daily-update.yml/badge.svg" alt="Daily Career Portals Sync" /></a>
  <a href="https://tivrin.com/extension"><img src="https://img.shields.io/badge/Chrome_Extension-1--Click_Apply-111111?style=for-the-badge&logo=googlechrome&logoColor=FACC15" alt="AI Job Copilot Extension" /></a>
  <a href="https://tivrin.com/companies"><img src="https://img.shields.io/badge/All_34,000+_Employers-tivrin.com-111111?style=for-the-badge&logo=safari&logoColor=FACC15" alt="Browse All Employers on Tivrin" /></a>
  <a href="https://t.me/tivrinjobs"><img src="https://img.shields.io/badge/Telegram-@tivrinjobs-111111?style=for-the-badge&logo=telegram&logoColor=38BDF8" alt="Telegram Alerts" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Verified_Direct_Portals-${portals.length}-16a34a?style=flat-square" alt="Verified Direct Portals" />
  <img src="https://img.shields.io/badge/Live_Open_Roles-${totalOpenRoles.toLocaleString("en-US")}+-2563eb?style=flat-square" alt="Live Open Roles" />
  <img src="https://img.shields.io/badge/Stated_Pay_Employers-${statedPayCount}-7c3aed?style=flat-square" alt="Stated Pay Employers" />
  <img src="https://img.shields.io/badge/Updates-Daily_at_06:45_UTC-111111?style=flat-square" alt="Daily Sync" />
</p>

</div>

> **⚡ Skip repetitive portal forms across Workday, Greenhouse, Lever, Ashby & custom career sites:** Install [**AI Job Copilot by Tivrin**](https://chromewebstore.google.com/detail/ai-job-copilot-by-tivrin/lgbahmiopiikenffpkiddgokmfojeljo) ([extension guide](https://tivrin.com/extension)) to autofill applications in 1 click directly from your profile. Star this repo to bookmark 500+ verified direct career portals refreshed every day!

---

## Live Directory Summary

- **Last synced:** \`${updatedHuman}\`
- **Verified direct career portals:** **${portals.length}** employers (**${statedPayCount}** with employer-stated pay ranges visible)
- **Live open roles across listed portals:** **${totalOpenRoles.toLocaleString("en-US")}+**
- **Machine-readable open exports:** [\`data/portals.json\`](data/portals.json) · [\`data/portals.csv\`](data/portals.csv)

### Coverage by Category

| Directory Section | Verified Portals | Live Open Roles |
| :--- | :---: | :---: |
${regionSummaryRows}

### Coverage by ATS Platform

| ATS / Career Portal Platform | Employers | Share |
| :--- | :---: | :---: |
${atsRows}

---

## Candidate & Developer Toolkit

- [**1-Click Autofill Extension (Chrome, Edge, Firefox, Opera)**](https://tivrin.com/extension) — Autofill Workday, Greenhouse, Lever, Ashby, and every company's careers site in 1 click ([Chrome Web Store](https://chromewebstore.google.com/detail/ai-job-copilot-by-tivrin/lgbahmiopiikenffpkiddgokmfojeljo) · [Download Desktop & Mobile Apps](https://tivrin.com/download)).
- [**ATS Resume Templates & Negotiation Scripts (OSS)**](https://github.com/Tivrin/ats-resume-and-negotiation-templates) — Open-source Markdown, LaTeX & Plaintext resumes, counter-offer scripts & STAR interview guides.
- [**AI JD Keyword Match**](https://tivrin.com/tools/jd-match) · [**ATS Resume Score**](https://tivrin.com/tools/resume-score) · [**Offer Compare**](https://tivrin.com/tools/offer-compare) · [**Salary Calculator**](https://tivrin.com/tools/salary-calculator) · [**2026 Hiring Pulse Report**](https://tivrin.com/reports/hiring-pulse-2026)
- [**Global Visa Sponsor & Eligibility Checker**](https://tivrin.com/tools/visa-checker) — Look up US H-1B, UK Skilled Worker, and Singapore EP sponsors + 5-country eligibility.
- [**100%-Remote Global Jobs Feed (10,700+ Roles)**](https://tivrin.com/feeds/generic-remote.xml) — Dedicated zero-auth XML feed of verified 100%-remote roles across 28 global markets.
- **MCP Server (\`tivrin-mcp-server 1.3.1\`, 9 Tools):** Connect \`https://tivrin.com/mcp/public\` or run \`npx -y github:Tivrin/tivrin-mcp-server\` ([Connector Guide](https://tivrin.com/connector)).
- [**Query Live Roles Inside Claude, ChatGPT or Cursor (Zero-Auth MCP)**](https://tivrin.com/mcp/public) — \`claude mcp add --transport http tivrin-public https://tivrin.com/mcp/public\` ([MCP setup & CLI](https://github.com/Tivrin/tivrin-mcp-server) · [Connector Guide](https://tivrin.com/connector))

### For Hiring Teams & Staffing Agencies

- [**AI Job Description & Scorecard Generator**](https://tivrin.com/tools/jd-generator) — Turn a role brief into a structured JD, interview rubric, and 20-second publish link.
- [**Hiring Cost & ROI Calculator**](https://tivrin.com/tools/hiring-cost-calculator) — Compare agency fees vs. AI-screened direct hiring across global markets.
- [**Staffing Agency Pro**](https://tivrin.com/agencies) · [**Hiring Autopilot for Employers**](https://tivrin.com/employers) · [**Embeddable Widgets & Live Hiring Badges**](https://tivrin.com/widgets)

---

${sectionBlocks}

---

## How This Directory Stays Live & Accurate

Every day at **06:45 UTC**, GitHub Actions ([daily-update.yml](.github/workflows/daily-update.yml)) runs [\`scripts/update_portals.mjs\`](scripts/update_portals.mjs):

1. Queries Tivrin's live verified employer directory (\`https://tivrin.com/companies\`) and live JSON feeds (\`/feeds/rss/remote.json\`, \`global.json\`, \`gulf.json\`, \`ai-ml.json\`, \`tech.json\`, \`finance.json\`).
2. Verifies each employer's official direct career portal URL (Workday, Greenhouse, Lever, Ashby, SmartRecruiters, Eightfold, Oracle/Taleo, iCIMS, SuccessFactors, or corporate career site) and filters out third-party job boards and staffing aggregators.
3. Refreshes live open role counts, stated-pay flags, primary hiring hubs, and canonical 1-click Tivrin company URLs.
4. Regenerates \`README.md\`, [\`data/portals.json\`](data/portals.json), and [\`data/portals.csv\`](data/portals.csv).

## Contributing & License

Want to suggest a direct employer career portal or ATS classifier improvement? See [CONTRIBUTING.md](CONTRIBUTING.md) or open an issue/PR. Released under the [MIT License](LICENSE).

<div align="center">

Built by [**Tivrin**](https://tivrin.com) · [Browse All 34,000+ Employers](https://tivrin.com/companies) · [2026 Hiring Pulse](https://tivrin.com/reports/hiring-pulse-2026) · [Download Apps](https://tivrin.com/download) · [Browser Extension](https://tivrin.com/extension) · [iOS](https://apps.apple.com/in/app/id6831881624) · [Android](https://play.google.com/store/apps/details?id=com.highlisted.app) · [MCP Server](https://github.com/Tivrin/tivrin-mcp-server)

</div>
`;
}

async function main() {
  console.log("Discovering live verified employers from https://tivrin.com/companies + RSS JSON feeds...");
  const slugSet = new Set();
  const knownNames = new Set();
  const feedHints = { remote: new Set(), gulf: new Set(), global: new Set() };
  const feedEmployersToQuery = new Set();

  // 0. Load verified portal baseline from data/portals.json
  const prevMap = new Map();
  try {
    const prevRaw = await fs.readFile(path.join(ROOT, "data", "portals.json"), "utf8");
    const prevJson = JSON.parse(prevRaw);
    for (const p of prevJson.portals || []) {
      if (p?.slug && p?.portal_url) {
        prevMap.set(p.slug, p);
        slugSet.add(p.slug);
      }
      if (p?.name) knownNames.add(normalizeKey(p.name));
    }
    console.log(`Loaded ${prevMap.size} verified portals from data/portals.json.`);
  } catch {
    // ignore if initial run
  }

  // 1. Live RSS JSON feeds for remote, gulf, global, ai-ml, tech, finance
  const feedTopics = ["remote", "gulf", "global", "ai-ml", "tech", "finance"];
  await Promise.all(feedTopics.map(async (topic) => {
    const raw = await fetchText(`https://tivrin.com/feeds/rss/${topic}.json`);
    if (!raw) return;
    try {
      const json = JSON.parse(raw);
      for (const item of json.items || []) {
        const parts = String(item.title || "").split(" — ");
        if (parts.length > 1) {
          const emp = parts[parts.length - 1].trim();
          if (emp && emp.length >= 2 && !JUNK_EMPLOYER_RE.test(emp)) {
            const k = normalizeKey(emp);
            if (topic === "remote") feedHints.remote.add(k);
            if (topic === "gulf") feedHints.gulf.add(k);
            if (topic === "global" || topic === "ai-ml") feedHints.global.add(k);
            feedEmployersToQuery.add(emp);
          }
        }
      }
    } catch {
      // ignore
    }
  }));

  // 2. Paginated top directory pages (pages 1..10 -> ~600 top active employers, polite concurrency=2)
  const dirStats = new Map();
  const pageNums = Array.from({ length: 10 }, (_, i) => i + 1);
  const pageHtmls = await mapConcurrent(pageNums, 2, (p) => fetchText(`https://tivrin.com/companies?page=${p}`));
  for (const html of pageHtmls) {
    for (const slug of extractSlugsFromDirectoryHtml(html)) slugSet.add(slug);
    for (const [slug, st] of extractDirectoryStatsFromHtml(html)) dirStats.set(slug, st);
  }

  // 3. Focused incremental searches (top new remote/global/GCC queries not yet in baseline, polite concurrency=2)
  const allQueries = [...new Set([...SEED_QUERIES, ...[...feedEmployersToQuery].slice(0, 40)])]
    .filter((q) => {
      const k = normalizeKey(q);
      return ![...knownNames].some((kn) => kn.includes(k));
    })
    .slice(0, 15);
  console.log(`Querying ${allQueries.length} incremental employer searches (concurrency=2)...`);
  const seedHtmls = await mapConcurrent(allQueries, 2, (q) =>
    fetchText(`https://tivrin.com/companies?q=${encodeURIComponent(q)}`)
  );
  for (const html of seedHtmls) {
    for (const slug of extractSlugsFromDirectoryHtml(html).slice(0, 2)) slugSet.add(slug);
    for (const [slug, st] of extractDirectoryStatsFromHtml(html)) dirStats.set(slug, st);
  }

  // 4. Refresh live counts on baseline entries seen on directory pages + inspect new candidates & a daily audit rotation
  const refreshedPrev = new Map();
  for (const [slug, prev] of prevMap) {
    const cleanPrevPortal = cleanPortalUrl(prev.portal_url);
    if (!cleanPrevPortal || JUNK_EMPLOYER_RE.test(prev.name) || /\bgst\b/i.test(prev.name)) continue;
    const st = dirStats.get(slug);
    const nKey = normalizeKey(prev.name);
    const isRemoteFeed = feedHints.remote.has(nKey);
    const isGulfFeed = feedHints.gulf.has(nKey);
    const isGlobalFeed = feedHints.global.has(nKey);
    const updatedHubs = st?.hubs || prev.hubs;
    const region = classifyRegion({
      hubs: updatedHubs,
      descTag: "",
      ats: prev.ats,
      name: prev.name,
      isRemoteFeed,
      isGulfFeed,
      isGlobalFeed,
    });
    refreshedPrev.set(slug, {
      ...prev,
      open_roles: st?.openRoles > 0 ? st.openRoles : prev.open_roles,
      hubs: isRemoteFeed && !/remote/i.test(updatedHubs) ? `${updatedHubs} · Remote` : updatedHubs,
      region,
    });
  }

  const newSlugs = [...slugSet].filter((s) => !prevMap.has(s));
  const dayBucket = Math.floor(Date.now() / 86400000) % 9;
  const auditRotation = [...prevMap.keys()].filter((_, idx) => idx % 9 === dayBucket);
  const auditSample = auditRotation.slice(0, 45);
  const fullRebuild = prevMap.size < MIN_PORTALS;
  const slugsToInspect = fullRebuild
    ? [...slugSet].slice(0, 720)
    : [...newSlugs.slice(0, 60), ...auditSample];

  console.log(
    `Inspecting ${slugsToInspect.length} candidate employer pages cleanly ` +
    `(${newSlugs.length} new discovered, ${auditSample.length} daily audit sample, concurrency=${CONCURRENCY})...`
  );
  const inspectedList = await mapConcurrent(slugsToInspect, CONCURRENCY, (slug) => inspectCompany(slug, feedHints));
  for (let i = 0; i < slugsToInspect.length; i++) {
    const slug = slugsToInspect[i];
    const fresh = inspectedList[i];
    if (fresh) {
      refreshedPrev.set(slug, fresh);
    } else if (!fullRebuild && auditSample.includes(slug)) {
      // Only remove rotated audit slug if not actively listed in today's directory snapshot and floor stays healthy
      if (!dirStats.has(slug) && refreshedPrev.size > MIN_PORTALS + 20) refreshedPrev.delete(slug);
    }
  }

  const valid = [...refreshedPrev.values()].filter(Boolean).sort((a, b) => b.open_roles - a.open_roles);
  const seenNames = new Set();
  const seenHosts = new Set();
  const deduped = [];
  for (const item of valid) {
    const nKey = normalizeKey(item.name);
    const isSharedAtsPath = /(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|breezy\.hr|recruitee\.com|jobvite\.com)$/i.test(item.portal_host);
    const portalKey = isSharedAtsPath ? item.portal_url.toLowerCase() : item.portal_host;
    if (seenNames.has(nKey) || seenHosts.has(portalKey)) continue;
    seenNames.add(nKey);
    seenHosts.add(portalKey);
    deduped.push(item);
  }

  // Balanced selection prioritizing Global/Remote, Gulf, Global Enterprise ATS, then Enterprise/APAC
  const byRegion = { "global-remote": [], "gulf-gcc": [], "global-ats": [], "enterprise-apac": [] };
  for (const d of deduped) (byRegion[d.region] || byRegion["enterprise-apac"]).push(d);

  const selected = [];
  const addFrom = (arr, limit) => { for (const x of arr.slice(0, limit)) selected.push(x); };
  addFrom(byRegion["global-remote"], 140);
  addFrom(byRegion["gulf-gcc"], 100);
  addFrom(byRegion["global-ats"], 240);
  addFrom(byRegion["enterprise-apac"], Math.max(0, MAX_PORTALS - selected.length));

  const selSlugs = new Set(selected.map((x) => x.slug));
  for (const d of deduped) {
    if (selected.length >= MAX_PORTALS) break;
    if (!selSlugs.has(d.slug)) { selSlugs.add(d.slug); selected.push(d); }
  }

  console.log(
    `Selected ${selected.length} verified direct portals (total candidates=${deduped.length}): ` +
    `global-remote=${selected.filter((x) => x.region === "global-remote").length}, ` +
    `gulf-gcc=${selected.filter((x) => x.region === "gulf-gcc").length}, ` +
    `global-ats=${selected.filter((x) => x.region === "global-ats").length}, ` +
    `enterprise-apac=${selected.filter((x) => x.region === "enterprise-apac").length}`
  );

  if (selected.length < MIN_PORTALS) {
    throw new Error(`Expected at least ${MIN_PORTALS} verified direct career portals, got ${selected.length}`);
  }

  const updatedIso = new Date().toISOString();
  const readme = buildReadme(selected, updatedIso);
  const csv = buildCsv(selected);
  if (/free\s+for\s+job\s*seekers|\?utm_|&utm_|\bgst\b/i.test(readme)) {
    throw new Error("Copy-policy firewall triggered on generated README.md!");
  }

  await fs.mkdir(path.join(ROOT, "data"), { recursive: true });
  await fs.writeFile(path.join(ROOT, "README.md"), readme, "utf8");
  await fs.writeFile(path.join(ROOT, "data", "portals.csv"), csv, "utf8");
  await fs.writeFile(
    path.join(ROOT, "data", "portals.json"),
    JSON.stringify({
      updated_at: updatedIso,
      source: "https://tivrin.com/companies",
      total_portals: selected.length,
      total_open_roles: selected.reduce((s, x) => s + x.open_roles, 0),
      stated_pay_employers: selected.filter((x) => x.stated_pay).length,
      portals: selected,
    }, null, 2) + "\n",
    "utf8"
  );
  console.log("SUCCESS: Regenerated clean global-first README.md, data/portals.json, data/portals.csv!");
}

main().catch((err) => { console.error(err); process.exit(1); });
