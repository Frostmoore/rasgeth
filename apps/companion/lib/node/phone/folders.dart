// iPhone and iPad: the person chooses folders (3.19, phase 3), and those folders are the whole
// file system the node offers. Apple lets an app reach only what the person picked, through
// security-scoped bookmarks (Swift side: ios/Runner/NodeBridge.swift). The chosen folders appear as
// the top-level names of one root `/`: `Documents/notes.txt` is the file `notes.txt` in the folder
// called Documents. Nothing leaves a chosen folder (`..` is refused).
import '../ops.dart';

/// Names for folder paths: the last segment, `Name 2` for a repeat, `Folder` for a bare root.
Map<String, String> folderNames(List<String> paths) {
  final out = <String, String>{};
  for (final p in paths) {
    final parts = p.replaceAll(r'\', '/').split('/').where((s) => s.isNotEmpty);
    final base = parts.isEmpty ? 'Folder' : parts.last;
    var name = base;
    for (var n = 2; out.containsKey(name); n++) {
      name = '$base $n';
    }
    out[name] = p;
  }
  return out;
}

class FolderFiles extends NodeFiles {
  FolderFiles({Map<String, String>? folders}) : folders = folders ?? {}, super(home: '/');

  /// Name to real path, in the order they were chosen.
  Map<String, String> folders;

  void setFolders(List<String> paths) => folders = folderNames(paths);

  @override
  String get root => '/';

  /// The segments of [p] under the root; `..` is refused.
  List<String> _segments(String p) {
    var s = p.trim().replaceAll(r'\', '/');
    if (s.startsWith('~/')) s = s.substring(2);
    final parts = [
      for (final x in s.split('/'))
        if (x.isNotEmpty && x != '.') x,
    ];
    if (parts.contains('..')) {
      throw const NodeOpError('refused', 'Paths cannot leave the chosen folders ("..")');
    }
    return parts;
  }

  String _folder(String name) {
    final f = folders[name];
    if (f == null) {
      throw NodeOpError(
        'not-found',
        folders.isEmpty
            ? 'The person has not chosen any folder on this device yet'
            : 'No chosen folder called "$name"; the chosen folders are: ${folders.keys.join(', ')}',
      );
    }
    return f;
  }

  @override
  String resolve(String p) {
    final parts = _segments(p);
    if (parts.isEmpty) {
      throw const NodeOpError('invalid', 'Name a file inside one of the chosen folders');
    }
    final base = _folder(parts.first);
    final rest = parts.skip(1).join('/');
    return rest.isEmpty ? base : '${base.replaceFirst(RegExp(r'/+$'), '')}/$rest';
  }

  @override
  Future<Map<String, Object?>> run(Map<String, dynamic> b) async {
    final top = _segments('${b['path'] ?? ''}').isEmpty;
    switch (b['action']) {
      case 'root':
        return {'root': root};
      case 'exists' when top:
        return {'value': true};
      case 'isFile' when top:
        return {'value': false};
      default:
        return super.run(b);
    }
  }

  @override
  Future<List<String>> glob(String pattern, String? under) async {
    final parts = _segments(under ?? '');
    final out = <String>[];
    final names = parts.isEmpty ? folders.keys.toList() : [parts.first];
    for (final name in names) {
      final real = _folder(name);
      final inside = parts.length > 1 ? parts.skip(1).join('/') : null;
      for (final f in await NodeFiles(home: real, windows: false).glob(pattern, inside)) {
        out.add('$name/$f');
        if (out.length >= kGlobCap) break;
      }
    }
    out.sort();
    return out;
  }
}
