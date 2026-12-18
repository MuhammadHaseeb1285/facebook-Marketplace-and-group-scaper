"""Harmless stand-in for testing the console: a menu, live output and a long wait."""
import time

print("REHEARSAL: nothing real happens here.")
print("  1) Countdown\n  2) Long hold (test the Stop button)\n  3) Quit")
choice = input("Choose 1-3: ").strip()
if choice == "1":
    for n in range(5, 0, -1):
        print(f"T-minus {n}")
        time.sleep(0.4)
    print("Countdown done (pretend)")
elif choice == "2":
    n = 0
    while True:
        n += 1
        print(f"holding... {n}")
        time.sleep(0.5)
else:
    print("Goodbye.")
