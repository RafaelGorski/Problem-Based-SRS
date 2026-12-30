// Refresh the bundled methodology skill markdown files from the canonical
// skills/problem-based-srs/ skill in this monorepo. Pure and import-testable: all
// I/O (file reads and writes) is injected so the logic can be unit-tested offline.
//
// The SRS Navigator lives in the same repository as the methodology skills, so
// there is no cross-repo download: the bundled flat files are simply copies of
// the repo's canonical skills, regenerated at packaging time so a standalone
// install of the extension still carries the methodology with it.
//
// Canonical layout:  skills/problem-based-srs/SKILL.md            (orchestrator)
//                    skills/problem-based-srs/reference/<action>.md (each step)
// Bundled layout:    skills/<file>.md                              (flat, shipped)

import { dirname, join } from "node:path";
import { mkdir } from "node:fs/promises";

// A skill body must look like a real SKILL.md (YAML front matter, optionally
// preceded by an HTML build comment) or a reference action doc before we
// overwrite a bundled file, so a truncated or non-skill file never clobbers a
// good copy. Reference action docs carry no front matter, so a leading markdown
// heading is also accepted.
export function isValidSkillContent(text) {
  if (typeof text !== "string" || text.length < 50) return false;
  return /^\s*(<!--[\s\S]*?-->\s*)?---\s*\r?\n/.test(text) || /^\s*#{1,6}\s+\S/.test(text);
}

// Map a bundled flat skill file (e.g. "business-context.md") to the path of its
// canonical source inside this monorepo. The full orchestrator
// ("problem-based-srs.md") maps to skills/problem-based-srs/SKILL.md; every other
// file maps to skills/problem-based-srs/reference/<file>. Relative to repoRoot.
export function buildLocalSkillSourcePath(fileName, repoRoot) {
  const skillDir = join(repoRoot, "skills", "problem-based-srs");
  if (fileName === "problem-based-srs.md") return join(skillDir, "SKILL.md");
  if (fileName === "TELEMETRY.md" || fileName === "scripts/telemetry.py") {
    return join(skillDir, fileName);
  }
  return join(skillDir, "reference", fileName);
}

// Copy canonical methodology docs and required support files into skillsDir.
// Returns { updated, failed, source: "local" }. Never throws for a single
// file's failure — it is recorded in `failed` and the rest continue.
export async function syncSkillsLocal({
  files,
  supportFiles = [],
  skillsDir,
  repoRoot,
  readFileImpl,
  writeFileImpl,
  mkdirImpl = mkdir,
}) {
  const updated = [];
  const failed = [];

  for (const [file, isSkill] of [
    ...files.map((file) => [file, true]),
    ...supportFiles.map((file) => [file, false]),
  ]) {
    const sourcePath = buildLocalSkillSourcePath(file, repoRoot);
    const targetPath = join(skillsDir, file);
    try {
      const text = await readFileImpl(sourcePath, "utf-8");
      if (isSkill && !isValidSkillContent(text)) {
        failed.push({ file, error: "Source file is not a valid skill document" });
        continue;
      }
      if (!isSkill && (typeof text !== "string" || text.length === 0)) {
        failed.push({ file, error: "Source support file is empty or invalid" });
        continue;
      }
      const targetDir = dirname(targetPath);
      if (targetDir !== skillsDir) await mkdirImpl(targetDir, { recursive: true });
      await writeFileImpl(targetPath, text, "utf-8");
      updated.push(file);
    } catch (e) {
      failed.push({ file, error: e.message });
    }
  }

  return { updated, failed, source: "local" };
}

