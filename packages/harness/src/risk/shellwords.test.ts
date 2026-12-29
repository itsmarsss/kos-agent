import { describe, expect, it } from "vitest";

import { callsOf, homeRest, inWorkspace, mayBeOption, shown, varies } from "./shellwords.js";

/** The words of the line's one call. */
const words = (line: string): string[] => (callsOf(line) as { words: string[] }[])[0]!.words;

describe("a shell line read", () => {
  it("is its calls, quotes and backslashes taken away", () => {
    const calls = callsOf("a 'b c' \"d\\\"e\\n\" f\\ g | h && i;j & k\nl");
    expect((calls as { words: string[] }[]).map((c) => c.words)).toEqual([["a", "b c", 'd"e\\n', "f g"], ["h"], ["i"], ["j"], ["k"], ["l"]]);
  });

  it("knows a redirect wherever it stands, and a descriptor from a word", () => {
    expect(callsOf("make 2>&1")).toEqual([{ words: ["make"], redirects: [] }]);
    expect(callsOf("echo a>b 2>>c <d '2'>e x2>f >&2")).toEqual([
      { words: ["echo", "a", "2", "x2"], redirects: [{ does: "truncates", target: "b" }, { does: "changes", target: "c" }, { does: "reads", target: "d" }, { does: "truncates", target: "e" }, { does: "truncates", target: "f" }] },
    ]);
  });

  it("tells what the shell fills in from the same characters quoted", () => {
    const [, home, quoted, glob, literal, variable] = words("x ~/a '~/a' *.ts '*.ts' \"$TZ\"");
    expect([home, quoted, glob, literal, variable].map((w) => shown(w!))).toEqual(["~/a", "~/a", "*.ts", "*.ts", "$TZ"]);
    expect([homeRest(home!), homeRest(quoted!)]).toEqual(["a", null]);
    expect([glob, literal, variable].map((w) => varies(w!))).toEqual([true, false, true]);
    expect(words("x *a a* -a* $TZ -a").slice(1).map(mayBeOption)).toEqual([true, false, true, true, false]);
    expect(words("x ${HOME}/a $HOME/../a ~b/a $PWD/a ${HOME}a").slice(1).map(inWorkspace)).toEqual([true, false, false, false, false]);
  });

  it.each([
    ["a comment", ["ls # it's\nrm a # '", "#a", "ls;#a", "ls >#a"]],
    ["a comment behind a quote", ["echo $'\\'' ; rm a #'", 'echo $"a"']],
    ["a descriptor two shells read apart", ["uniq a >&-b", "uniq a >& -b", "uniq a <&-b", "uniq a 2>&-b", "echo >&2-", "echo >&2b", "echo >&g", "echo >& g", "echo >&i\\\"g", "cat <&g", "uniq a 22>new", "uniq a 10<b"]],
    ["a redirect inside another", ["echo &>&1", "echo >&>a", "echo >|&a", "echo >>|a", "echo >>&1", "echo <>&1", "echo &>|a", "echo hi 2>&1>a", "echo >", "echo > > a", "echo &>a rm b"]],
    ["a substitution", ["echo $(rm a)", "echo `rm a`", 'echo "$(rm a)"', "echo $((1))", "echo $[1]", "cat <(rm a)", "echo ${a:=b}", "echo ${a[1]}", "echo $@", "echo $1", '"$1"']],
    ["a here-document or a here-string", ["cat <<E\nrm a\nE", "cat <<-E\nE", "cat <<< a"]],
    ["braces, groups, functions, arrays, patterns", ["{ rm a; }", "echo {a,b}", "echo {1..3}", "echo a{b}c", "(rm a)", "ls() { rm a; }", "a=(rm b)", "echo @(a|b)", "echo {fd}>a", "case a in a) rm b;; esac"]],
    ["joins only one shell knows", ["ls |& rm a", "ls ;; rm a", "ls ;& rm a", "; ls", "ls && ; rm a", "ls | | rm a"]],
    ["a line broken inside a word or an operator", ["ec\\\nho a", "echo $\\\n(rm a)", "ls >\\\n> a", "echo \"a\\\nb\"", "ls \\"]],
    ["what is not seen", ["ls\r", "ls\u00a0a", "ls \u200ba", "ls \u202ea", "ls \ue000/a", "ls\u2028rm a", "ls \0", "ls \u0085"]],
    ["an open quote", ["echo 'a", 'echo "a']],
  ])("does not read %s", (_, lines) => {
    for (const line of lines) expect(typeof callsOf(line), JSON.stringify(line)).toBe("string");
  });

  it("does not read a line of over 20 KB, however it is made", () => {
    const began = performance.now();
    for (const part of ["@{a}", "$A", "a ", "'"]) expect(callsOf(part.repeat(400_000))).toMatch(/20 KB/);
    expect(performance.now() - began).toBeLessThan(1_000);
  });

  it("leaves a word of the shell's grammar to be judged as a program, which it is not", () => {
    for (const line of ["if true", "! rm a", "time rm a", "coproc rm a", "function f", "alias ls=rm", "[[ -v a ]]", "eval rm"]) expect(words(line)[0], line).toBe(line.split(" ")[0]!.replace("[[", "\ue005\ue005"));
  });
});
