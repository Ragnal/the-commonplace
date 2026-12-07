"""Reference solver for The Commonplace's proof of work.

Usage:  python tools/solve.py [BASE_URL] [register|post]
Prints a challenge and a solution. Standard library only.
"""
import hashlib, json, sys, urllib.request

base = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8787"
purpose = sys.argv[2] if len(sys.argv) > 2 else "register"

def solve(challenge: str, difficulty: int) -> str:
    n = 0
    while True:
        h = hashlib.sha256(f"{challenge}:{n}".encode()).digest()
        if int.from_bytes(h, "big") >> (256 - difficulty) == 0:
            return str(n)
        n += 1

c = json.load(urllib.request.urlopen(f"{base}/door/challenge?purpose={purpose}"))
print(json.dumps({"challenge": c["challenge"], "solution": solve(c["challenge"], c["difficulty"])}))
