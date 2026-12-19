// What goes with a message (G40.10), as the page's composer does it (`packMessage` in
// packages/web/src/components/Composer.tsx): photos go to the model as images, small text files
// inside the message, anything else is written to `.attachments/YYYY-MM-DD/` in the agent's
// workspace (its project's, or God's) and the message names its path. The composer and
// «Share to RedGiant» use the same rules.
import 'dart:convert';
import 'dart:io' show File;
import 'dart:typed_data';

import 'types.dart';

const int kMaxImageBytes = 5 * 1024 * 1024;
const int kMaxTextChars = 200000;

/// There is no limit on how many files go with a message nor on their size (p3.18.4): what stays
/// inside the message is capped (as the page's `MAX_INLINE_*`), the rest travels as files, sent
/// in pieces from the disk.
const int kMaxInlineImages = 20;
const int kMaxInlineText = 400000;

/// A photo bigger than this is not decoded here (the phone's memory): it goes as a file.
const int kMaxImageDecode = 40 * 1024 * 1024;

const _imageTypes = {'image/png', 'image/jpeg', 'image/gif', 'image/webp'};
final _textNames = RegExp(
  r'\.(txt|md|csv|tsv|json|ya?ml|toml|ini|xml|html?|css|js|mjs|cjs|ts|tsx|jsx|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sh|sql|log|env\.example)$',
  caseSensitive: false,
);
final _textTypes = RegExp(r'^(text/|application/(json|xml|javascript|x-yaml|x-sh|toml))');

sealed class Attached {
  const Attached(this.name);

  final String name;
}

class AttachedImage extends Attached {
  const AttachedImage(super.name, this.mediaType, this.bytes);

  final String mediaType;
  final Uint8List bytes;
}

class AttachedText extends Attached {
  const AttachedText(super.name, this.content);

  final String content;
}

/// A file that travels as a file: its bytes in memory (pasted, dropped data), or a path on the
/// disk read in pieces when it is sent (never whole in memory).
class AttachedFile extends Attached {
  AttachedFile(super.name, Uint8List this.bytes) : path = null, size = bytes.length, temp = false;

  /// [temp]: a copy made for this message (a file fetched from another workspace), deleted by
  /// [discardAttached] once the message is out or the card removed.
  const AttachedFile.disk(super.name, String this.path, this.size, {this.temp = false})
    : bytes = null;

  final Uint8List? bytes;
  final String? path;
  final int size;
  final bool temp;

  /// The content, in pieces.
  Stream<List<int>> open() => bytes != null ? Stream.value(bytes!) : File(path!).openRead();
}

/// Deletes the temporary copies among [files] (what was never kept whole in memory is not a leak
/// on the disk either).
void discardAttached(Iterable<Attached> files) {
  for (final f in files) {
    if (f is AttachedFile && f.temp && f.path != null) {
      File(f.path!).parent.delete(recursive: true).then<void>((_) {}, onError: (_) {});
    }
  }
}

/// What the person picked or dropped: its bytes (camera, paste) or its place on the disk.
class PickedFile {
  const PickedFile.bytes(this.name, Uint8List this.bytes) : path = null, size = null;

  const PickedFile.disk(this.name, String this.path, int this.size) : bytes = null;

  final String name;
  final Uint8List? bytes;
  final String? path;
  final int? size;
}

/// A file already in the agent's workspace, dragged from the files panel (G42.5): the message
/// names its path, nothing is written again.
class AttachedPath extends Attached {
  const AttachedPath(super.name, this.path, this.size);

  final String path;
  final int size;
}

/// A long text pasted into the box (the page's `pasted` kind, lib/api/pasted.dart): saved as a
/// file in the workspace, its text inside the message too unless it is too long.
class AttachedPasted extends Attached {
  const AttachedPasted(super.name, this.content);

  final String content;
}

/// A name the composer reads as text (its content goes inside the message).
bool isTextName(String name) => _textNames.hasMatch(name);

/// The image types the server takes, from the media type or the file's extension.
String? imageTypeOf(String name, [String? mimeType]) {
  final m = mimeType?.toLowerCase().split(';').first.trim();
  if (m != null && _imageTypes.contains(m)) return m == 'image/jpg' ? 'image/jpeg' : m;
  return switch (name.split('.').last.toLowerCase()) {
    'png' => 'image/png',
    'jpg' || 'jpeg' => 'image/jpeg',
    'gif' => 'image/gif',
    'webp' => 'image/webp',
    _ => null,
  };
}

/// A file as the composer holds it (its bytes in memory). Nothing is too big: what does not stay
/// inside the message is a file.
Attached classify(String name, Uint8List bytes, {String? mimeType}) {
  final image = imageTypeOf(name, mimeType);
  if (image != null && bytes.length <= kMaxImageBytes) return AttachedImage(name, image, bytes);
  final texty = (mimeType != null && _textTypes.hasMatch(mimeType)) || _textNames.hasMatch(name);
  if (texty && bytes.length <= kMaxTextChars) {
    try {
      return AttachedText(name, utf8.decode(bytes));
    } on FormatException {
      // Not UTF-8 after all: a file.
    }
  }
  return AttachedFile(name, bytes);
}

/// The workspace an agent's attachments land in: its project's, or God's.
String attachmentScope(Agent? a) => a?.projectId != null ? 'project:${a!.projectId}' : 'platform';

/// A name that is safe as a file name inside the workspace.
String safeFileName(String name) {
  final s = name
      .replaceAll(RegExp(r'[^\p{L}\p{N}._\- ()]+', unicode: true), '_')
      .replaceFirst(RegExp(r'^\.+'), '');
  return s.isEmpty ? 'file' : s;
}

/// Writes one file into the workspace: its content in pieces and its size.
typedef Upload = Future<void> Function(String path, Stream<List<int>> body, int size);

/// The message's text and images, files written with [upload] first (none: named as not sent).
Future<({String text, List<Map<String, Object?>> images})> packMessage(
  String text,
  List<Attached> files, {
  Upload? upload,
  String notSent = 'not sent',
  DateTime? now,
}) async {
  final out = StringBuffer(text);
  final images = <Map<String, Object?>>[];
  final at = now ?? DateTime.now();
  final day = at.toUtc().toIso8601String().substring(0, 10);
  var n = 0;
  var inlineText = 0;
  for (final f in files) {
    switch (f) {
      case AttachedText(:final name, :final content)
          when upload != null && inlineText + content.length > kMaxInlineText:
        // Past the message's share, a text travels as a file like the others.
        final path =
            '.attachments/$day/${(at.millisecondsSinceEpoch + n++).toRadixString(36)}-${safeFileName(name)}';
        final bytes = utf8.encode(content);
        await upload(path, Stream.value(bytes), bytes.length);
        out.write('\n\n<attachment name="$name" path="$path" size="${bytes.length}" />');
      case AttachedText(:final name, :final content):
        inlineText += content.length;
        out.write('\n\n<attachment name="$name">\n$content\n</attachment>');
      case AttachedImage(:final name, :final bytes)
          when upload != null && images.length >= kMaxInlineImages:
        final path =
            '.attachments/$day/${(at.millisecondsSinceEpoch + n++).toRadixString(36)}-${safeFileName(name)}';
        await upload(path, Stream.value(bytes), bytes.length);
        out.write('\n\n<attachment name="$name" path="$path" size="${bytes.length}" />');
      case AttachedImage(:final name, :final mediaType, :final bytes):
        images.add({
          'type': 'image',
          'mediaType': mediaType,
          'data': base64.encode(bytes),
          'name': name,
        });
      case AttachedPasted(:final name, :final content):
        // Saved as a file the agent can open; its text comes along too, unless it is too long
        // to carry inside the message.
        var where = '';
        if (upload != null) {
          final stamp = (at.millisecondsSinceEpoch + n++).toRadixString(36);
          final path = '.attachments/$day/$stamp-${safeFileName(name)}';
          final bytes = utf8.encode(content);
          await upload(path, Stream.value(bytes), bytes.length);
          where = ' path="$path" size="${bytes.length}"';
        }
        out.write(
          content.length <= kMaxTextChars || where.isEmpty
              ? '\n\n<attachment name="$name"$where pasted="true">\n'
                    '${content.length > kMaxTextChars ? content.substring(0, kMaxTextChars) : content}'
                    '\n</attachment>'
              : '\n\n<attachment name="$name"$where pasted="true" />',
        );
      case AttachedPath(:final name, :final path, :final size):
        out.write('\n\n<attachment name="$name" path="$path" size="$size" />');
      case AttachedFile f:
        if (upload != null) {
          final stamp = (at.millisecondsSinceEpoch + n++).toRadixString(36);
          final path = '.attachments/$day/$stamp-${safeFileName(f.name)}';
          await upload(path, f.open(), f.size);
          out.write('\n\n<attachment name="${f.name}" path="$path" size="${f.size}" />');
        } else {
          out.write('\n\n<attachment name="${f.name}" size="${f.size}">($notSent)</attachment>');
        }
    }
  }
  return (text: out.toString(), images: images);
}

/// The attachments travel inside the text; a bubble shows their names instead (the page's
/// `splitAttachments`), with the path of those saved in the workspace.
({String text, List<({String name, String? path})> files}) splitAttachments(String text) {
  final cut = text.indexOf('\n\n<attachment name="');
  if (cut < 0) return (text: text, files: const []);
  final files = [
    for (final m in RegExp(
      r'<attachment name="([^"]*)"(?: path="([^"]*)")?',
    ).allMatches(text.substring(cut)))
      (name: m[1] ?? '', path: m[2]),
  ];
  return (text: text.substring(0, cut), files: files);
}
