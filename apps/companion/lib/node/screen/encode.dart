// A raw picture to the JPEG an agent receives: scaled down to [maxWidth] (never up) and
// compressed, in another isolate (a 4K screen takes a second in Dart).
import 'dart:isolate';
import 'dart:typed_data';

import 'package:image/image.dart' as img;

import 'driver.dart';
import 'geometry.dart';

const int kLookQuality = 72;

/// [raw] as a [ScreenShot]; the reported size is the screen's real one, not the picture's.
Future<ScreenShot> encodeShot(RawShot raw, int? maxWidth) async {
  final jpeg = await Isolate.run(() => encodeShotSync(raw, maxWidth));
  return ScreenShot(jpeg, raw.width, raw.height);
}

Uint8List encodeShotSync(RawShot raw, int? maxWidth) {
  final w = raw.width;
  final h = raw.height;
  // Packed rows, opaque (the X of BGRX is not an alpha).
  final px = Uint8List(w * h * 4);
  for (var y = 0; y < h; y++) {
    final from = y * raw.stride;
    final to = y * w * 4;
    px.setRange(to, to + w * 4, raw.bytes, from);
    for (var i = to + 3; i < to + w * 4; i += 4) {
      px[i] = 255;
    }
  }
  var image = img.Image.fromBytes(
    width: w,
    height: h,
    bytes: px.buffer,
    numChannels: 4,
    order: raw.bgra ? img.ChannelOrder.bgra : img.ChannelOrder.rgba,
  );
  final (sw, sh) = scaledSize(w, h, maxWidth);
  if (sw != w) {
    image = img.copyResize(image, width: sw, height: sh, interpolation: img.Interpolation.average);
  }
  return Uint8List.fromList(img.encodeJpg(image, quality: kLookQuality));
}
