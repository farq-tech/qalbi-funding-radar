'use strict';
/**
 * Sites that answer only from inside Saudi Arabia (checked from Saudi lines and data centres on 1 Jan 2027) are read
 * through a small relay there: scripts/saudi-relay.sh. The relay only opens the connection (CONNECT); TLS, the
 * radar's own user agent and robots.txt stay between the radar and the site. Sites that refuse automated reading
 * from Saudi Arabia as well (سبق، بنك الجزيرة، هيلة، كايك، التعاونية، سابك) are deliberately not here.
 * Off unless SAUDI_RELAY_URL (http://address:port) and SAUDI_RELAY_TOKEN are both set.
 */
const HOSTS = ['ehsan.sa', 'alwatan.com.sa', 'jch.org.sa', 'abh.org.sa', 'bankalbilad.com.sa', 'sib.com.sa', 'anb.com.sa', 'bsf.sa', 'sab.com', 'bupa.com.sa'];

const enabled = () => Boolean(process.env.SAUDI_RELAY_URL && process.env.SAUDI_RELAY_TOKEN);
/** The site itself with or without www; not its other subdomains (grant portals, sign-in pages). */
function listed(url) { try { const u = new URL(url); return u.protocol === 'https:' && HOSTS.includes(u.hostname.replace(/^www\./, '')); } catch { return false; } }
const relayed = url => enabled() && listed(url);

let agent = null, agentKey = '';
function dispatcher() {
  const { SAUDI_RELAY_URL: uri, SAUDI_RELAY_TOKEN: token } = process.env, key = `${uri} ${token}`;
  if (key !== agentKey) { const { ProxyAgent } = require('undici'); agent?.close().catch(() => {}); agent = new ProxyAgent({ uri, token: `Bearer ${token}` }); agentKey = key; }
  return agent;
}
/** fetch for the monitor: through the relay for the listed sites, direct for every other. */
function relayFetch(url, options) {
  return relayed(String(url)) ? require('undici').fetch(url, { ...options, dispatcher: dispatcher() }) : globalThis.fetch(url, options);
}
module.exports = { HOSTS, enabled, listed, relayed, relayFetch };
