/**
 * Tells public unicast IP addresses apart from every other kind (private, loopback, link-local, multicast, documentation, ...)
 * Ranges follow the IANA special-purpose address registries: https://www.iana.org/assignments/iana-ipv4-special-registry and https://www.iana.org/assignments/iana-ipv6-special-registry
 */

import { BlockList, isIP } from "net";

const buildList = (type: "ipv4" | "ipv6", ranges: [network: string, prefix: number][]): BlockList => {
	const list = new BlockList();
	for (const [network, prefix] of ranges) list.addSubnet(network, prefix, type);
	return list;
};

const specialIPv4 = buildList("ipv4", [
	["0.0.0.0", 8], // "This network"
	["10.0.0.0", 8], // Private
	["100.64.0.0", 10], // Carrier-grade NAT
	["127.0.0.0", 8], // Loopback
	["169.254.0.0", 16], // Link-local
	["172.16.0.0", 12], // Private
	["192.0.0.0", 24], // IETF protocol assignments
	["192.0.2.0", 24], // Documentation
	["192.88.99.0", 24], // Former 6to4 relay anycast
	["192.168.0.0", 16], // Private
	["198.18.0.0", 15], // Benchmarking
	["198.51.100.0", 24], // Documentation
	["203.0.113.0", 24], // Documentation
	["224.0.0.0", 4], // Multicast
	["240.0.0.0", 4] // Reserved, including the broadcast address
]);

// The only IPv6 block IANA hands out for global unicast. Loopback, unspecified, unique local, link-local, multicast,
// IPv4-mapped (::ffff:0:0/96) and NAT64 (64:ff9b::/96, 64:ff9b:1::/48) addresses are all outside it.
const globalUnicastIPv6 = buildList("ipv6", [["2000::", 3]]);

const specialIPv6 = buildList("ipv6", [
	["2001::", 23], // IETF protocol assignments, including Teredo, benchmarking and ORCHID
	["2001:db8::", 32], // Documentation
	["2002::", 16], // 6to4
	["3fff::", 20] // Documentation
]);

/** Whether an IP address is known to be public unicast. Anything that is not a plain IP address is not. */
export function isPublicAddress(address: string): boolean {
	switch (isIP(address)) {
		case 4:
			return !specialIPv4.check(address, "ipv4");
		case 6:
			return globalUnicastIPv6.check(address, "ipv6") && !specialIPv6.check(address, "ipv6");
		default:
			return false;
	}
}

/** The IP address written directly in a URL, or null when the host is a domain name. `URL` has already normalized forms such as `https://2130706433/`. */
export function literalAddress(url: URL): string | null {
	const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
	return isIP(host) ? host : null;
}
