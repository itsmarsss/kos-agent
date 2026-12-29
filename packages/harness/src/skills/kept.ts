import { nodeTooOld, skillProblem, tableProblem } from "./imports.js";
import { readSkills, SKILL_NAME, skillHash, skillHashNow, type SkillRecord } from "./manifest.js";
import type { SkillPromoter } from "./promote.js";
import { jailedProgram } from "../sandbox/jail.js";
import type { SkillJail } from "../sandbox/runner.js";
import type { Workspace } from "../store/workspace.js";

/** What the owner has said of the workspace's skills, and where a script runs. */
export interface SkillRules {
  promoter: SkillPromoter;
  /** Names the owner has switched off, read fresh so a toggle takes effect at once. */
  disabled: () => string[];
  /** Script skills promoted, by the sandbox or an approved commit, with their files' hash then: these run without asking while it holds. */
  promoted: () => Record<string, string>;
  /** A skill just promoted, kept with the hash of the files that were. */
  markPromoted: (name: string, hash: string) => void;
  /** Where the jail comes from; the platform's own by default. */
  jail?: SkillJail;
}

/**
 * The workspace's skills as the owner left them: which are on, which they
 * said yes to as their files are now, and why one does not run. Read fresh
 * each time, by the skill tools and by a schedule's check alike, so the two
 * never judge a script apart.
 */
export class KeptSkills {
  constructor(
    readonly ws: Workspace,
    readonly rules: SkillRules,
  ) {}

  /** Any skill by its name; throws, saying which exist or what is wrong with it. */
  find(name: string): SkillRecord {
    if (!SKILL_NAME.test(name)) throw new Error(`not a skill name: ${name}`);
    const { skills, invalid } = readSkills(this.ws);
    const found = skills.find((s) => s.manifest.name === name);
    if (found) return found;
    const broken = invalid.find((i) => i.name === name);
    if (broken) throw new Error(`skill ${name} is not usable: ${broken.reason}`);
    throw new Error(`no skill named ${name}; skills.list shows what exists`);
  }

  /** A script skill by its name. */
  script(name: string): SkillRecord {
    const skill = this.find(name);
    if (skill.manifest.kind !== "script") {
      throw new Error(`${name} is a prompt skill: read it with skills.use, there is nothing to run`);
    }
    return skill;
  }

  hashNow(skill: SkillRecord): string | undefined {
    return skillHashNow(this.ws, skill);
  }

  /** Whether the owner's yes is to its files as they are now. */
  isPromoted(skill: SkillRecord): boolean {
    const hash = this.hashNow(skill);
    return hash !== undefined && this.rules.promoted()[skill.manifest.name] === hash;
  }

  isOff(skill: SkillRecord): boolean {
    return this.rules.disabled().includes(skill.manifest.name);
  }

  assertOn(skill: SkillRecord): void {
    if (this.isOff(skill)) throw new Error(`${skill.manifest.name} is switched off by the owner; it can be turned on in Settings`);
  }

  /** Why a script cannot run on this machine, refused before anyone is asked: an old Node, or no jail for it. */
  noRun(): string | false {
    const old = nodeTooOld();
    if (old) return old;
    try {
      jailedProgram(process.execPath, [], { workspaceRoot: this.ws.root, ...this.rules.jail });
      return false;
    } catch (err) {
      return `a script skill runs only in a jail, and ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** Why this one is not run: the machine's reasons, or KOS's tables in its code. */
  noRunOf(skill: SkillRecord | undefined): string | false {
    const problem = skill && tableProblem(this.ws, skill);
    return this.noRun() || (problem ? `${skill!.manifest.name} does not run: ${problem}` : false);
  }

  /** Why the owner is not asked to keep this one. */
  noKeep(skill: SkillRecord | undefined): string | false {
    const problem = skill && skillProblem(this.ws, skill);
    return this.noRun() || (problem ? `${skill!.manifest.name} cannot be kept: ${problem}` : false);
  }

  /** The owner's yes holds for the files they were shown, by their hash then; changed since, it is not a yes to these. */
  assertAsked(skill: SkillRecord, asked: unknown, again: string): string {
    const hash = skillHash(this.ws, skill);
    if (asked !== hash) throw new Error(`${skill.manifest.name} changed after the owner was asked, so that yes is not to this code. ${again}`);
    const problem = skillProblem(this.ws, skill);
    if (problem) throw new Error(`${skill.manifest.name} cannot be kept: ${problem}`);
    return hash;
  }
}
