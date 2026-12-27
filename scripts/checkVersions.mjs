// Fails when package.json, package-lock.json, and the plugin manifest disagree on the version.
import fs from "node:fs";

const read = (path) => JSON.parse(fs.readFileSync(path, "utf8"));

const { version } = read("package.json");
const lockVersion = read("package-lock.json").version;
const manifestVersion = read("com.mcawful.pbstreamdeck.sdPlugin/manifest.json").Version;

if (lockVersion !== version || manifestVersion !== `${version}.0`) {
	console.error(
		`Versions do not match: package.json ${version}, package-lock.json ${lockVersion}, manifest.json ${manifestVersion} (expected ${version}.0).`,
	);
	process.exit(1);
}
