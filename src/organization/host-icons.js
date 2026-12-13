'use strict';
// Icons for hosts and groups.
//
// A host or group can have an icon of its own (stored in its organizer metadata and
// synchronized). Without one, a host gets an icon chosen from words in its name, display
// name and hostname ("db-1" gets a database, "bastion" a shield), unless the user turned
// automatic icons off. Every icon has a default color, used when the host has no color.
//
// The drawings themselves live in the Webviews (sidebar/icons.js); this module only knows
// their names, so the extension can validate what a Webview or a synchronized snapshot sends.

/** Icons a user can choose, in the order the menus show them: [name, label, default color]. */
const HOST_ICON_CHOICES = Object.freeze([
    ['server', 'Server', null],
    ['monitor', 'Computer', null],
    ['globe', 'Web server', '#4ade80'],
    ['database', 'Database', '#fb923c'],
    ['shield', 'Bastion / firewall', '#94a3b8'],
    ['cloud', 'Cloud', '#60a5fa'],
    ['container', 'Containers', '#22d3ee'],
    ['storage', 'Storage / backup', '#facc15'],
    ['mail', 'Mail', '#f472b6'],
    ['network', 'Router / network', '#a3e635'],
    ['chart', 'Monitoring', '#c084fc'],
    ['tools', 'Build / CI', '#f87171'],
    ['git', 'Git', '#fb923c'],
    ['chip', 'Raspberry Pi / IoT', '#f472b6'],
    ['home', 'Home', '#4ade80'],
    ['flask', 'Test / staging', '#c084fc'],
    ['terminal', 'Terminal', null],
].map(Object.freeze));

const HOST_ICONS = Object.freeze(HOST_ICON_CHOICES.map(([name]) => name));

/** Icons that may be given to a group: the default folder, or any host icon. */
const GROUP_ICONS = Object.freeze(['folder', ...HOST_ICONS]);

const DEFAULT_COLORS = Object.freeze(Object.fromEntries(HOST_ICON_CHOICES.filter(([, , color]) => color).map(([name, , color]) => [name, color])));

/**
 * Words that choose an icon, checked in this order. A word matches a whole part of the name:
 * parts are separated by anything other than letters, so "db" matches "db-1" and "prod.db"
 * but not "dbadmin"; "web" matches "web01" because digits separate parts too.
 */
const KEYWORDS = Object.freeze([
    ['database', ['db', 'database', 'sql', 'mysql', 'mariadb', 'postgres', 'postgresql', 'pg', 'psql', 'mongo', 'mongodb', 'redis', 'elastic', 'elasticsearch', 'clickhouse', 'cassandra']],
    ['shield', ['bastion', 'jump', 'jumphost', 'gateway', 'gw', 'vpn', 'firewall', 'fw', 'wireguard', 'wg', 'pfsense', 'opnsense', 'proxy']],
    ['container', ['docker', 'k8s', 'kube', 'kubernetes', 'k3s', 'swarm', 'container', 'containers', 'podman', 'rancher', 'nomad', 'portainer']],
    ['storage', ['nas', 'backup', 'backups', 'storage', 'nfs', 'minio', 'ceph', 'truenas', 'synology', 'files', 'fileserver', 'archive']],
    ['mail', ['mail', 'smtp', 'imap', 'mx', 'postfix', 'exchange', 'mailserver']],
    ['network', ['router', 'switch', 'mikrotik', 'unifi', 'ubiquiti', 'edgerouter', 'openwrt', 'ap', 'dns', 'pihole', 'pi-hole', 'adguard']],
    ['chart', ['monitor', 'monitoring', 'grafana', 'prometheus', 'zabbix', 'nagios', 'metrics', 'logs', 'logging', 'kibana', 'loki', 'uptime']],
    ['tools', ['ci', 'cd', 'build', 'builder', 'runner', 'jenkins', 'buildkite', 'drone', 'teamcity', 'agent', 'worker']],
    ['git', ['git', 'gitlab', 'gitea', 'forgejo', 'github', 'bitbucket']],
    ['chip', ['pi', 'raspberry', 'raspberrypi', 'rpi', 'iot', 'esp', 'arduino', 'jetson']],
    ['flask', ['staging', 'stage', 'test', 'testing', 'qa', 'dev', 'sandbox', 'lab', 'uat', 'preview']],
    ['globe', ['web', 'www', 'nginx', 'apache', 'httpd', 'caddy', 'traefik', 'site', 'wordpress', 'wp', 'shop', 'store', 'app', 'api', 'frontend', 'cdn', 'lb', 'loadbalancer', 'haproxy']],
    ['monitor', ['proxmox', 'pve', 'esxi', 'vcenter', 'hyperv', 'kvm', 'xen', 'desktop', 'laptop', 'workstation', 'pc', 'mac', 'macbook', 'imac', 'windows', 'win']],
    ['home', ['home', 'homelab', 'homeassistant', 'hass']],
    ['cloud', ['cloud', 'aws', 'ec2', 'azure', 'gcp', 'gce', 'hetzner', 'digitalocean', 'droplet', 'linode', 'vultr', 'ovh', 'vps']],
]);

/** Lower-case words of a name: `Prod-DB_01.example` -> ['prod', 'db', 'example']. */
function wordsOf(text) {
    return String(text || '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/**
 * The icon suggested by a host's names, or undefined when nothing matches.
 * The alias and display name count before the hostname: a host named "nas" at
 * "web.example.com" is a NAS.
 * @param {{ alias: string, label?: string, hostname?: string }} host
 * @returns {string | undefined}
 */
function suggestHostIcon({ alias, label, hostname }) {
    for (const source of [alias, label, hostname]) {
        const words = new Set(wordsOf(source));
        // "pi-hole" is one name but two words.
        if (/pi-?hole/i.test(String(source || ''))) words.add('pihole');
        if (!words.size) continue;
        for (const [icon, keywords] of KEYWORDS) {
            if (keywords.some((keyword) => words.has(keyword))) return icon;
        }
    }
    return undefined;
}

function isValidHostIcon(icon) {
    return typeof icon === 'string' && HOST_ICONS.includes(icon);
}

function isValidGroupIcon(icon) {
    return typeof icon === 'string' && GROUP_ICONS.includes(icon);
}

/** The color an icon has when its host has none, or undefined for the neutral icons. */
function defaultIconColor(icon) {
    return DEFAULT_COLORS[icon];
}

module.exports = { HOST_ICON_CHOICES, HOST_ICONS, GROUP_ICONS, suggestHostIcon, isValidHostIcon, isValidGroupIcon, defaultIconColor };
