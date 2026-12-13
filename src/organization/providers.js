'use strict';
// Where a server runs (AWS, Hetzner, a home network, ...), guessed from its HostName only.
//
// Nothing is looked up: no DNS query and no network request. A hostname is recognized by its
// domain (`*.compute.amazonaws.com`, `*.your-server.de`), an IPv4 address by the private and
// Tailscale ranges and by well-known address blocks of the large hosting companies. The
// blocks are a selection, not a complete list: an address outside them simply shows no
// provider. A hostname that is only an alias for another name cannot be recognized.

/** [provider, domain suffixes]; a hostname matches when it ends with `.suffix` or equals it. */
const DOMAIN_RULES = Object.freeze([
    ['Tailscale', ['ts.net']],
    ['AWS', ['amazonaws.com', 'amazonaws.com.cn', 'aws.dev']],
    ['Azure', ['cloudapp.azure.com', 'cloudapp.net', 'azure.com', 'azurewebsites.net']],
    ['Google Cloud', ['googleusercontent.com', 'cloud.goog', 'gcp']],
    ['DigitalOcean', ['digitalocean.com', 'ondigitalocean.app', 'digitaloceanspaces.com']],
    ['Hetzner', ['your-server.de', 'hetzner.com', 'hetzner.cloud', 'your-storagebox.de', 'hetzner.de']],
    ['OVH', ['ovh.net', 'ovh.com', 'ovh.ca', 'kimsufi.com', 'soyoustart.com', 'ovhcloud.com']],
    ['Linode', ['linode.com', 'linodeusercontent.com', 'members.linode.com', 'ip.linodeusercontent.com']],
    ['Vultr', ['vultr.com', 'vultrusercontent.com', 'choopa.net']],
    ['Contabo', ['contaboserver.net', 'contabo.net', 'contabo.com']],
    ['Scaleway', ['scw.cloud', 'scaleway.com', 'online.net', 'poneytelecom.eu']],
    ['Oracle Cloud', ['oraclecloud.com', 'oraclevcn.com']],
    ['LAN', ['local', 'lan', 'home', 'internal', 'localdomain', 'home.arpa', 'intranet', 'corp']],
]);

/**
 * [provider, CIDR blocks]. More specific blocks win over larger ones (OVH's 54.36.0.0/14
 * lies inside AWS's 54.0.0.0/8), so the order here does not matter.
 */
const ADDRESS_RULES = Object.freeze([
    ['LAN', ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16']],
    ['Tailscale', ['100.64.0.0/10']],
    ['Hetzner', [
        '5.9.0.0/16', '5.75.128.0/17', '23.88.0.0/17', '37.27.0.0/16', '46.4.0.0/16', '49.12.0.0/15', '65.21.0.0/16',
        '65.108.0.0/15', '78.46.0.0/15', '88.99.0.0/16', '88.198.0.0/16', '91.107.128.0/17', '94.130.0.0/16',
        '95.216.0.0/15', '116.202.0.0/15', '128.140.0.0/17', '135.181.0.0/16', '136.243.0.0/16', '138.199.128.0/17',
        '138.201.0.0/16', '142.132.128.0/17', '144.76.0.0/16', '148.251.0.0/16', '157.90.0.0/16', '159.69.0.0/16',
        '162.55.0.0/16', '167.233.0.0/16', '167.235.0.0/16', '168.119.0.0/16', '176.9.0.0/16', '178.63.0.0/16',
        '178.156.128.0/17', '188.34.128.0/17', '188.40.0.0/16', '195.201.0.0/16', '213.133.96.0/19', '213.239.192.0/18',
    ]],
    ['DigitalOcean', [
        '45.55.0.0/16', '46.101.0.0/16', '64.225.0.0/16', '68.183.0.0/16', '104.131.0.0/16', '104.236.0.0/16',
        '107.170.0.0/16', '128.199.0.0/16', '134.122.0.0/16', '134.209.0.0/16', '137.184.0.0/16', '138.68.0.0/16',
        '138.197.0.0/16', '139.59.0.0/16', '142.93.0.0/16', '143.110.128.0/17', '143.198.0.0/16', '146.190.0.0/16',
        '157.230.0.0/16', '157.245.0.0/16', '159.65.0.0/16', '159.89.0.0/16', '159.203.0.0/16', '161.35.0.0/16',
        '164.90.128.0/17', '164.92.64.0/18', '165.22.0.0/16', '165.227.0.0/16', '167.71.0.0/16', '167.99.0.0/16',
        '167.172.0.0/16', '174.138.0.0/17', '178.62.0.0/16', '178.128.0.0/16', '188.166.0.0/16', '206.81.0.0/19',
        '206.189.0.0/16', '209.97.128.0/18',
    ]],
    ['OVH', [
        '5.39.0.0/17', '5.135.0.0/16', '5.196.0.0/16', '37.59.0.0/16', '37.187.0.0/16', '46.105.0.0/16', '51.38.0.0/16',
        '51.68.0.0/16', '51.75.0.0/16', '51.77.0.0/16', '51.79.0.0/16', '51.81.0.0/16', '51.83.0.0/16', '51.89.0.0/16',
        '51.91.0.0/16', '51.161.0.0/16', '51.178.0.0/16', '51.195.0.0/16', '51.210.0.0/16', '51.222.0.0/16',
        '51.254.0.0/15', '54.36.0.0/14', '87.98.128.0/17', '91.121.0.0/16', '92.222.0.0/16', '94.23.0.0/16',
        '135.125.0.0/16', '137.74.0.0/16', '139.99.0.0/16', '141.94.0.0/15', '144.217.0.0/16', '145.239.0.0/16',
        '147.135.0.0/16', '149.56.0.0/16', '149.202.0.0/16', '151.80.0.0/16', '158.69.0.0/16', '164.132.0.0/16',
        '167.114.0.0/16', '176.31.0.0/16', '178.32.0.0/15', '188.165.0.0/16', '192.95.0.0/18', '193.70.0.0/17',
        '198.27.64.0/18', '198.50.128.0/17', '213.32.0.0/17', '213.251.128.0/18',
    ]],
    ['Scaleway', ['51.15.0.0/16', '51.158.0.0/15', '62.210.0.0/16', '163.172.0.0/16', '195.154.0.0/16', '212.47.224.0/19', '212.83.128.0/18']],
    ['Linode', [
        '23.92.16.0/20', '45.33.0.0/17', '45.56.64.0/18', '45.79.0.0/16', '50.116.0.0/18', '66.175.208.0/20',
        '69.164.192.0/19', '72.14.176.0/20', '96.126.96.0/19', '139.144.0.0/16', '139.162.0.0/16', '143.42.0.0/16',
        '170.187.128.0/17', '172.104.0.0/15', '172.232.0.0/13', '173.230.128.0/19', '173.255.192.0/18', '178.79.128.0/18',
        '192.46.208.0/20', '194.195.208.0/20', '198.58.96.0/19',
    ]],
    ['Vultr', [
        '45.32.0.0/16', '45.63.0.0/17', '45.76.0.0/15', '64.176.0.0/16', '66.42.32.0/19', '78.141.192.0/18',
        '95.179.128.0/17', '104.156.224.0/19', '104.207.128.0/19', '108.61.0.0/16', '136.244.64.0/18', '139.180.128.0/17',
        '140.82.0.0/18', '144.202.0.0/16', '149.28.0.0/16', '155.138.128.0/17', '199.247.0.0/19', '207.148.0.0/18',
        '209.250.224.0/19', '217.69.0.0/20',
    ]],
    ['Contabo', [
        '5.189.128.0/17', '62.171.128.0/17', '75.119.128.0/17', '144.91.64.0/18', '161.97.0.0/16', '164.68.96.0/19',
        '167.86.64.0/18', '173.212.192.0/18', '173.249.0.0/18', '194.163.128.0/17', '207.180.192.0/18', '213.136.64.0/18',
    ]],
    ['Oracle Cloud', [
        '129.146.0.0/16', '129.151.0.0/16', '129.153.0.0/16', '130.61.0.0/16', '130.162.0.0/16', '132.145.0.0/16',
        '132.226.0.0/16', '140.238.0.0/16', '141.144.0.0/16', '141.147.0.0/16', '144.24.0.0/16', '150.136.0.0/16',
        '152.67.0.0/16', '152.70.0.0/16', '158.101.0.0/16', '168.138.0.0/16',
    ]],
    ['AWS', ['3.0.0.0/8', '13.32.0.0/12', '15.152.0.0/13', '18.128.0.0/9', '35.152.0.0/13', '34.192.0.0/10', '44.192.0.0/10', '52.0.0.0/10', '54.0.0.0/8', '99.77.0.0/16']],
    ['Google Cloud', ['34.64.0.0/10', '34.128.0.0/10', '35.184.0.0/13', '35.192.0.0/12', '35.208.0.0/12', '35.224.0.0/12', '35.240.0.0/13', '104.154.0.0/15', '104.196.0.0/14', '130.211.0.0/16', '146.148.0.0/17']],
    ['Azure', ['13.64.0.0/11', '20.0.0.0/8', '40.64.0.0/10', '51.104.0.0/14', '52.96.0.0/11', '104.40.0.0/13', '137.116.0.0/15', '168.61.0.0/16', '191.232.0.0/13']],
]);

/** Parse `a.b.c.d` into an unsigned 32-bit number, or null for anything else. */
function parseIpv4(text) {
    const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
    if (!match) return null;
    const parts = match.slice(1).map(Number);
    if (parts.some((part) => part > 255)) return null;
    return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

/** Every block as { provider, base, mask, size }, most specific first. */
const BLOCKS = ADDRESS_RULES.flatMap(([provider, cidrs]) => cidrs.map((cidr) => {
    const [address, bits] = cidr.split('/');
    const size = Number(bits);
    const mask = size === 0 ? 0 : (0xffffffff << (32 - size)) >>> 0;
    return { provider, base: (parseIpv4(address) & mask) >>> 0, mask, size };
})).sort((a, b) => b.size - a.size);

/** Every provider name this module can return, for the filter. */
const PROVIDERS = Object.freeze([...new Set([...DOMAIN_RULES.map(([name]) => name), ...ADDRESS_RULES.map(([name]) => name)])]);

/**
 * The provider of a HostName, or undefined when it is not recognized.
 * @param {string | undefined} hostname
 * @returns {string | undefined}
 */
function detectProvider(hostname) {
    if (typeof hostname !== 'string' || !hostname) return undefined;
    const name = hostname.toLowerCase().replace(/\.$/, '');
    if (name === 'localhost' || name === '::1') return 'LAN';
    // IPv6 link-local, unique local and Tailscale (fd7a:115c:a1e0::/48) addresses.
    if (name.includes(':')) {
        if (name.startsWith('fd7a:115c:a1e0:')) return 'Tailscale';
        if (/^fe[89ab][0-9a-f]:/.test(name) || /^f[cd][0-9a-f]{2}:/.test(name)) return 'LAN';
        return undefined;
    }
    const address = parseIpv4(name);
    if (address !== null) {
        const block = BLOCKS.find((candidate) => ((address & candidate.mask) >>> 0) === candidate.base);
        return block?.provider;
    }
    // A single word ("nas", "proxmox") is resolved on the local network.
    if (!name.includes('.')) return 'LAN';
    for (const [provider, suffixes] of DOMAIN_RULES) {
        if (suffixes.some((suffix) => name === suffix || name.endsWith('.' + suffix))) return provider;
    }
    return undefined;
}

module.exports = { detectProvider, PROVIDERS, parseIpv4 };
