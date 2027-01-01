import { isPublicAddress, literalAddress } from "#utils/public-address";
import assert from "node:assert/strict";
import { test } from "node:test";

const PUBLIC: [kind: string, ...addresses: string[]][] = [
	["IPv4", "1.1.1.1", "8.8.8.8", "9.255.255.255", "11.0.0.0", "100.63.255.255", "100.128.0.0", "126.255.255.255", "128.0.0.1", "169.253.255.255", "169.255.0.0"],
	["IPv4 next to a special range", "172.15.255.255", "172.32.0.0", "192.0.1.1", "192.167.255.255", "192.169.0.0", "198.17.255.255", "198.20.0.0", "223.255.255.255"],
	["IPv6", "2001:200::1", "2001:4860:4860::8888", "2400:cb00::1", "2606:4700:4700::1111", "2a00:1450:4001:81b::200e", "2c0f:fb50::1"]
];

const NOT_PUBLIC: [kind: string, ...addresses: string[]][] = [
	["this network", "0.0.0.0", "0.255.255.255"],
	["private IPv4", "10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.255", "192.168.0.1", "192.168.255.255"],
	["carrier-grade NAT", "100.64.0.1", "100.127.255.255"],
	["IPv4 loopback", "127.0.0.1", "127.255.255.255"],
	["IPv4 link-local", "169.254.0.1", "169.254.10.20", "169.254.255.255"],
	["IETF protocol assignments", "192.0.0.1", "192.0.0.100", "2001::1", "2001:1ff:ffff::1"],
	["documentation", "192.0.2.1", "198.51.100.1", "203.0.113.1", "2001:db8::1", "3fff::1"],
	["former 6to4 relay", "192.88.99.1"],
	["benchmarking", "198.18.0.1", "198.19.255.255", "2001:2::1"],
	["IPv4 multicast", "224.0.0.1", "239.255.255.255"],
	["reserved IPv4", "240.0.0.1", "255.255.255.255"],
	["IPv6 unspecified and loopback", "::", "::1"],
	["IPv4-mapped", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:8.8.8.8"],
	["IPv4-compatible", "::127.0.0.1", "::8.8.8.8"],
	["NAT64", "64:ff9b::7f00:1", "64:ff9b::808:808", "64:ff9b:1::1"],
	["discard-only", "100::1"],
	["Teredo and ORCHID", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001:10::1", "2001:20::1"],
	["6to4", "2002::1", "2002:7f00:1::1", "2002:808:808::1"],
	["segment routing", "5f00::1"],
	["unique local", "fc00::1", "fd12:3456:789a::1"],
	["IPv6 link-local and site-local", "fe80::1", "fe80::1%eth0", "febf::1", "fec0::1"],
	["IPv6 multicast", "ff02::1", "ff0e::1"],
	["not an IP address", "", "localhost", "example.com", "127.1", "0x7f.0.0.1", "010.0.0.1", "[::1]", "8.8.8.8:443", "8.8.8.8 "]
];

for (const [kind, ...addresses] of PUBLIC) {
	void test(`is public: ${kind}`, () => {
		for (const address of addresses) assert.equal(isPublicAddress(address), true, address);
	});
}

for (const [kind, ...addresses] of NOT_PUBLIC) {
	void test(`is not public: ${kind}`, () => {
		for (const address of addresses) assert.equal(isPublicAddress(address), false, address);
	});
}

void test("reads the IP address written in a URL in any notation", () => {
	const cases: [url: string, address: string | null][] = [
		["https://8.8.8.8/hook", "8.8.8.8"],
		["https://2130706433/", "127.0.0.1"],
		["https://0x7f.1/", "127.0.0.1"],
		["https://017700000001/", "127.0.0.1"],
		["https://127.0.0.1./", "127.0.0.1"],
		["https://１２７.0.0.1/", "127.0.0.1"],
		["https://[::1]:8443/", "::1"],
		["https://[::ffff:127.0.0.1]/", "::ffff:7f00:1"],
		["https://[2606:4700:4700::1111]/", "2606:4700:4700::1111"],
		["https://localhost./", null],
		["https://example.com/", null],
		["https://127.0.0.1.example.com/", null]
	];
	for (const [url, address] of cases) assert.equal(literalAddress(new URL(url)), address, url);
});
