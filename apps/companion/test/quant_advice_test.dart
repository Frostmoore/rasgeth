// p3.15.11: the version of Qwen 4 that suits this computer, as the server's list says it (`quantAdvice`).
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/settings/api/models_api.dart';

Map<String, dynamic> choice(Map<String, dynamic>? advice) => {
  'id': 'qwen4-35b-a3b',
  'name': 'Qwen4 35B A3B',
  'repo': 'unsloth/Qwen4-35B-A3B-GGUF',
  'totalB': 35,
  'activeB': 3,
  'scores': {'smart': 4, 'code': 4, 'tools': 5, 'languages': 4},
  'file': {
    'file': 'UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf',
    'sizeGb': 33.7,
    'quant': 'UD-Q4_K_XL',
    'quality': 'good',
  },
  'smallestGb': 26.7,
  'quantAdvice': ?advice,
};

void main() {
  test('reads the advised version and why', () {
    final c = LocalChoice(choice({'quant': 'UD-IQ3_XXS', 'reason': 'cpu_ram'}));
    expect(c.quantAdvice?.quant, 'UD-IQ3_XXS');
    expect(c.quantAdvice?.reason, 'cpu_ram');
  });

  test('a computer where none fits has no quant; other models have no advice at all', () {
    final none = LocalChoice(choice({'quant': null, 'reason': 'too_small'}));
    expect(none.quantAdvice?.quant, isNull);
    expect(none.quantAdvice?.reason, 'too_small');
    expect(LocalChoice(choice(null)).quantAdvice, isNull);
  });
}
