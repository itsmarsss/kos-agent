# The leak test with one way out ($OPEN) let open: no guard, no policy, no wrapper around that page alone; $WIDE also takes its frame's sandbox off.
p = "packages/ui/src/widgets/artifact.chrome.test.ts"
s = open(p).read()
def sub(a, b):
    global s
    assert s.count(a) == 1, a
    s = s.replace(a, b)
sub('wrapperDocument(page(attempts(`${E}/${name}`)[name]!))', '(name === process.env.OPEN ? unguarded(attempts(`${E}/${name}`)[name]!).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "") : wrapperDocument(page(attempts(`${E}/${name}`)[name]!)))')
sub('</script><iframe sandbox="allow-scripts" srcdoc="${srcdoc(frame)}"></iframe></body>`);\n    requests.length = 0;', '</script><iframe ${name === process.env.OPEN && process.env.WIDE ? \'sandbox="allow-scripts allow-popups allow-forms allow-downloads allow-same-origin allow-modals"\' : \'sandbox="allow-scripts"\'} srcdoc="${srcdoc(frame)}"></iframe></body>`);\n    requests.length = 0;')
open(p, "w").write(s)
