// The key names an agent sends (`Enter`, `Escape`, `a`, `F5`, `ctrl`…) in one pure table, with the
// code each system wants: Windows virtual-key, X11 keysym, macOS virtual keycode. Everything that
// presses a key goes through [lookupKey]; the drivers hold no names of their own.

/// One key as the three systems know it. A [char] key (punctuation not in the table) has no codes:
/// the drivers type it as text.
class KeyDef {
  const KeyDef(this.name, {this.vk = 0, this.keysym = 0, this.mac = -1, this.extended = false})
    : char = null;
  const KeyDef.char(String this.char) : name = char, vk = 0, keysym = 0, mac = -1, extended = false;

  final String name;

  /// Windows virtual-key code.
  final int vk;

  /// X11 keysym.
  final int keysym;

  /// macOS virtual keycode (ANSI layout); -1 when it has none.
  final int mac;

  /// Windows: the key needs KEYEVENTF_EXTENDEDKEY (arrows, Home, Delete…).
  final bool extended;

  /// Set for a single character that is not in the table.
  final String? char;

  bool get isChar => char != null;
}

const _named = <KeyDef>[
  KeyDef('enter', vk: 0x0D, keysym: 0xFF0D, mac: 36),
  KeyDef('tab', vk: 0x09, keysym: 0xFF09, mac: 48),
  KeyDef('escape', vk: 0x1B, keysym: 0xFF1B, mac: 53),
  KeyDef('space', vk: 0x20, keysym: 0x20, mac: 49),
  KeyDef('backspace', vk: 0x08, keysym: 0xFF08, mac: 51),
  KeyDef('delete', vk: 0x2E, keysym: 0xFFFF, mac: 117, extended: true),
  KeyDef('insert', vk: 0x2D, keysym: 0xFF63, mac: 114, extended: true),
  KeyDef('home', vk: 0x24, keysym: 0xFF50, mac: 115, extended: true),
  KeyDef('end', vk: 0x23, keysym: 0xFF57, mac: 119, extended: true),
  KeyDef('pageup', vk: 0x21, keysym: 0xFF55, mac: 116, extended: true),
  KeyDef('pagedown', vk: 0x22, keysym: 0xFF56, mac: 121, extended: true),
  KeyDef('left', vk: 0x25, keysym: 0xFF51, mac: 123, extended: true),
  KeyDef('up', vk: 0x26, keysym: 0xFF52, mac: 126, extended: true),
  KeyDef('right', vk: 0x27, keysym: 0xFF53, mac: 124, extended: true),
  KeyDef('down', vk: 0x28, keysym: 0xFF54, mac: 125, extended: true),
  KeyDef('ctrl', vk: 0x11, keysym: 0xFFE3, mac: 59),
  KeyDef('shift', vk: 0x10, keysym: 0xFFE1, mac: 56),
  KeyDef('alt', vk: 0x12, keysym: 0xFFE9, mac: 58),
  KeyDef('meta', vk: 0x5B, keysym: 0xFFEB, mac: 55, extended: true),
];

const _aliases = <String, String>{
  'return': 'enter',
  'esc': 'escape',
  'del': 'delete',
  'ins': 'insert',
  'bksp': 'backspace',
  'pgup': 'pageup',
  'page_up': 'pageup',
  'pgdn': 'pagedown',
  'page_down': 'pagedown',
  'arrowleft': 'left',
  'arrowright': 'right',
  'arrowup': 'up',
  'arrowdown': 'down',
  'control': 'ctrl',
  'option': 'alt',
  'cmd': 'meta',
  'command': 'meta',
  'win': 'meta',
  'windows': 'meta',
  'super': 'meta',
  ' ': 'space',
};

/// macOS keycodes of the ANSI layout's printable keys.
const _macChars = <String, int>{
  'a': 0,
  's': 1,
  'd': 2,
  'f': 3,
  'h': 4,
  'g': 5,
  'z': 6,
  'x': 7,
  'c': 8,
  'v': 9,
  'b': 11,
  'q': 12,
  'w': 13,
  'e': 14,
  'r': 15,
  'y': 16,
  't': 17,
  '1': 18,
  '2': 19,
  '3': 20,
  '4': 21,
  '6': 22,
  '5': 23,
  '=': 24,
  '9': 25,
  '7': 26,
  '-': 27,
  '8': 28,
  '0': 29,
  ']': 30,
  'o': 31,
  'u': 32,
  '[': 33,
  'i': 34,
  'p': 35,
  'l': 37,
  'j': 38,
  "'": 39,
  'k': 40,
  ';': 41,
  r'\': 42,
  ',': 43,
  '/': 44,
  'n': 45,
  'm': 46,
  '.': 47,
  '`': 50,
};

const _macF = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111];

final Map<String, KeyDef> _byName = () {
  final m = <String, KeyDef>{for (final k in _named) k.name: k};
  for (var i = 1; i <= 12; i++) {
    m['f$i'] = KeyDef('f$i', vk: 0x6F + i, keysym: 0xFFBD + i, mac: _macF[i - 1]);
  }
  for (var c = 0x61; c <= 0x7A; c++) {
    final ch = String.fromCharCode(c);
    m[ch] = KeyDef(ch, vk: c - 0x20, keysym: c, mac: _macChars[ch]!);
  }
  for (var c = 0x30; c <= 0x39; c++) {
    final ch = String.fromCharCode(c);
    m[ch] = KeyDef(ch, vk: c, keysym: c, mac: _macChars[ch]!);
  }
  return m;
}();

/// The key an agent named, or null when it is not one (`F13`, `banana`). A single other character
/// (`/`, `é`) comes back as a [KeyDef.char].
KeyDef? lookupKey(String name) {
  final raw = name.length == 1 ? name : name.trim();
  if (raw.isEmpty) return null;
  final lower = raw.toLowerCase();
  final found = _byName[_aliases[lower] ?? lower];
  if (found != null) return found;
  if (raw.runes.length == 1) return KeyDef.char(raw);
  return null;
}

/// The modifiers in the order they are pressed, as keys.
List<KeyDef> modifierKeys(List<String> names) {
  const order = ['ctrl', 'alt', 'shift', 'meta'];
  final out = <KeyDef>[];
  for (final n in order) {
    if (names.contains(n)) out.add(_byName[n]!);
  }
  return out;
}

/// macOS modifier flag masks (CGEventFlags), by modifier name.
const macFlags = <String, int>{'shift': 0x20000, 'ctrl': 0x40000, 'alt': 0x80000, 'meta': 0x100000};
