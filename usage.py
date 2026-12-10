#!/usr/bin/env python3
"""Count the AI tokens used on this laptop, per day, and write usage.json for the website.

Reads the local Claude Code and Codex logs. Only dates and token counts leave this script:
no prompts, file names, project names or account details.
"""
import datetime, glob, json, os, re, sys
from multiprocessing import Pool
from zoneinfo import ZoneInfo

HOME, TZ = os.path.expanduser('~'), ZoneInfo('America/Toronto')


def day(ts):
    return datetime.datetime.fromisoformat(ts.replace('Z', '+00:00')).astimezone(TZ).date().isoformat()


def claude(path):
    """message id -> (day, all tokens, tokens written, tokens re-read from cache). One reply is logged many times; keep the fullest."""
    out = {}
    with open(path, errors='replace') as f:
        for line in f:
            if '"usage"' not in line or '"assistant"' not in line:
                continue
            try:
                d = json.loads(line)
                m = d['message']
                u, ts, mid = m['usage'], d['timestamp'], m['id']
            except (ValueError, KeyError, TypeError):
                continue
            if d.get('type') != 'assistant' or m.get('model') == '<synthetic>':
                continue
            o = u.get('output_tokens') or 0
            t = o + sum(u.get(k) or 0 for k in ('input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'))
            if mid not in out or t > out[mid][1]:
                out[mid] = (day(ts), t, o, u.get('cache_read_input_tokens') or 0)
    return out


def codex(path):
    """(time, running total) -> the same four numbers. The key drops history copied into forked sessions."""
    out, seen = {}, None
    with open(path, errors='replace') as f:
        for line in f:
            if '"token_count"' not in line:
                continue
            try:
                d = json.loads(line)
                info = d['payload']['info']
                tot, last = info['total_token_usage'], info['last_token_usage']
            except (ValueError, KeyError, TypeError):
                continue
            n = tot['total_tokens']
            if n == seen:                        # the same count reported again
                continue
            seen = n
            out[(d['timestamp'], n)] = (day(d['timestamp']), last['total_tokens'], last['output_tokens'], last.get('cached_input_tokens') or 0)
    return out


def main(dest):
    os.nice(15)
    src = {
        'claude': (claude, glob.glob(HOME + '/.claude/projects/**/*.jsonl', recursive=True)),
        'codex': (codex, glob.glob(HOME + '/.codex/sessions/**/*.jsonl', recursive=True) + glob.glob(HOME + '/.codex/archived_sessions/**/*.jsonl', recursive=True)),
    }
    days = {}
    with Pool(8) as pool:
        for i, (fn, files) in enumerate(src.values()):
            best = {}
            for part in pool.imap_unordered(fn, files, chunksize=4):
                for k, v in part.items():
                    if k not in best or v[1] > best[k][1]:
                        best[k] = v
            for dd, *n in best.values():
                r = days.setdefault(dd, [0] * 6)
                for j in range(3):
                    r[i * 3 + j] += n[j]
    # Logs get deleted over time. A day that was counted before never goes down.
    if os.path.exists(dest):
        for k, *old in json.load(open(dest))['days']:
            r = days.setdefault(k, [0] * 6)
            for i in (0, 3):
                if old[i] > r[i]:
                    r[i:i + 3] = old[i:i + 3]
    data = {'updated': datetime.datetime.now(TZ).date().isoformat(),
            'columns': ['day', 'claude', 'claude_written', 'claude_reread', 'codex', 'codex_written', 'codex_reread'],
            'days': [[k, *v] for k, v in sorted(days.items())]}
    with open(dest + '.tmp', 'w') as f:
        f.write(json.dumps(data, separators=(',', ':')).replace('],[', '],\n['))
    os.replace(dest + '.tmp', dest)
    return data


if __name__ == '__main__':
    d = main(sys.argv[1] if len(sys.argv) > 1 else 'usage.json')
    s = [sum(r[i] for r in d['days']) for i in range(1, 7)]
    print(len(d['days']), 'days,', d['days'][0][0], 'to', d['days'][-1][0], '| Claude %.2fB, Codex %.2fB tokens' % (s[0] / 1e9, s[3] / 1e9))
