// p3.12.6: the «Improvements» in a local model's card, as the page's: the section with its four
// cards, the one dimmed with its lock and reason, the gold one we tried ourselves, the activation
// carrying No Repack, and the measurement asked first, then its window with both ways' speeds.
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rgcompanion/api/servers.dart';
import 'package:rgcompanion/api/token_store.dart';
import 'package:rgcompanion/api/types.dart';
import 'package:rgcompanion/app.dart';
import 'package:rgcompanion/app_state.dart';
import 'package:rgcompanion/settings/api/models_api.dart';
import 'package:rgcompanion/settings/models/improvements.dart';
import 'package:rgcompanion/settings/models/models_screen.dart';
import 'package:rgcompanion/theme/colors.dart';

import 'fake_models.dart';
import 'fake_server.dart';

Future<void> _settle(WidgetTester tester, [int rounds = 14]) async {
  for (var i = 0; i < rounds; i++) {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pump();
  }
  await tester.pump(const Duration(milliseconds: 400));
}

void main() {
  test('the engine body carries only what is on, Deep Field gating the first two', () {
    const long = EngineChoices(longContext: true);
    expect(long.body('cuda', 'm.gguf'), {
      'variant': 'cuda',
      'model': 'm.gguf',
      'longContext': true,
    });
    // Selective reading (p3.14.0) counts only next to Long context.
    expect(const EngineChoices(selectiveReading: true).body('cuda', 'm.gguf'), {
      'variant': 'cuda',
      'model': 'm.gguf',
    });
    expect(const EngineChoices(longContext: true, selectiveReading: true).body('cuda', 'm.gguf'), {
      'variant': 'cuda',
      'model': 'm.gguf',
      'longContext': true,
      'selectiveReading': true,
    });
    expect(long.body('cuda', 'm.gguf', stream: true), {
      'variant': 'cuda',
      'model': 'm.gguf',
      'stream': true,
    });
    const all = EngineChoices(
      bigChunks: true,
      prefetch: true,
      noRepack: true,
      speculative: 'draft',
    );
    expect(all.body('cuda', 'm.gguf'), {'variant': 'cuda', 'model': 'm.gguf', 'noRepack': true});
    expect(all.body('cuda', 'm.gguf', stream: true, draftModel: 'small.gguf'), {
      'variant': 'cuda',
      'model': 'm.gguf',
      'stream': true,
      'bigChunks': true,
      'moePrefetch': true,
      'noRepack': true,
      'speculative': 'draft',
      'draftModel': 'small.gguf',
    });
    expect(const EngineChoices(threads: 6, threadsBatch: 0).body('cpu', 'm.gguf'), {
      'variant': 'cpu',
      'model': 'm.gguf',
      'threads': 6,
    });
    expect(const EngineChoices().body('cpu', 'm.gguf'), {'variant': 'cpu', 'model': 'm.gguf'});
    expect(const EngineChoices(speculative: 'mtp').body('cpu', 'm.gguf'), {
      'variant': 'cpu',
      'model': 'm.gguf',
      'speculative': 'mtp',
    });
  });

  test('the gain in words', () {
    expect(gainText(2.88, 3.21), '+11%');
    expect(gainText(10, 9), '-10%');
    expect(gainText(0, 3), '');
  });

  test('the gold of the page is in both themes', () {
    expect(RgColors.light.gold, isNot(RgColors.dark.gold));
  });

  group('in the app', () {
    late FakeRedGiant server;
    late FakeModels fm;
    setUp(() async {
      HttpOverrides.global = null;
      server = await FakeRedGiant.start();
      fm = FakeModels(server.setup);
      server.modelsFake = fm;
    });
    tearDown(() => server.close());

    Future<void> open(WidgetTester tester, {String lang = 'it'}) async {
      final app =
          AppController(
              tokens: MemoryTokenStore(),
              prefs: MemoryAppPrefs(),
              platform: DevicePlatform.android,
              liveEnabled: false,
            )
            ..locale = Locale(lang)
            ..reduceMotion = true;
      await tester.runAsync(() => app.connect(server.base.toString(), 'secret'));
      tester.view.physicalSize = const Size(420, 6000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(RGCompanionApp(controller: app));
      await _settle(tester);
      final nav = tester.state<NavigatorState>(find.byType(Navigator).first);
      nav
          .push(
            MaterialPageRoute<void>(
              builder: (_) => ModelsScreen(poll: false, openUrl: (_) async => true),
            ),
          )
          .ignore();
      await _settle(tester);
    }

    Future<void> tap(WidgetTester tester, String key) async {
      final f = find.byKey(Key(key));
      await tester.ensureVisible(f.first);
      await tester.pump();
      await tester.tap(f.first);
      await _settle(tester);
    }

    Future<void> done(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(minutes: 3));
    }

    testWidgets('the section, a dimmed card with its reason and the gold one', (tester) async {
      await open(tester);
      await tap(tester, 'lm-card-qwen3-30b');
      expect(find.byKey(const Key('impr-section')), findsOneWidget);
      expect(find.text('Miglioramenti'), findsOneWidget);
      for (final id in [
        'prefetch',
        'bigChunks',
        'speculative',
        'noRepack',
        'longContext',
        'selectiveReading',
      ]) {
        expect(find.byKey(Key('impr-$id')), findsOneWidget, reason: id);
      }
      expect(find.text('Speculative Decoding'), findsOneWidget);
      // No MTP heads in this model: the choice is not offered.
      expect(find.byKey(const Key('impr-spec-ngram')), findsOneWidget);
      expect(find.byKey(const Key('impr-spec-mtp')), findsNothing);
      // Locked: the reason in words, and a dimmed card.
      expect(find.byKey(const Key('impr-lock-prefetch')), findsOneWidget);
      expect(find.textContaining('serve Deep Field'), findsNWidgets(2));
      final dim = tester.widget<Opacity>(
        find
            .ancestor(of: find.byKey(const Key('impr-prefetch')), matching: find.byType(Opacity))
            .first,
      );
      expect(dim.opacity, lessThan(1));
      // Gold: the star and our numbers.
      expect(find.byKey(const Key('impr-tested-noRepack')), findsOneWidget);
      // Two gold cards: No Repack and the recommended engine (3.12.10).
      expect(find.textContaining('Provato da noi su questo modello'), findsNWidgets(2));
      expect(find.textContaining('Scrittura da 2,88 a 3,21 token/s (+11%)'), findsOneWidget);
      expect(find.byKey(const Key('impr-tested-prefetch')), findsNothing);
      await done(tester);
    });

    testWidgets('3.12.10: the context bar with its gold mark, and its choice in the start', (
      tester,
    ) async {
      fm.files.add({'file': 'Qwen3-30B-A3B-Q4_K_M.gguf', 'bytes': 18500000000, 'partial': false});
      await open(tester);
      await tap(tester, 'lm-card-qwen3-30b');
      expect(find.byKey(const Key('context-bar')), findsOneWidget);
      expect(find.byKey(const Key('context-bar-mark')), findsOneWidget);
      expect(
        find.textContaining('Oltre 16k una parte del modello va sul processore'),
        findsOneWidget,
      );
      final slider = tester.widget<Slider>(find.byKey(const Key('context-bar-slider')));
      // The steps 4k 8k 16k 32k …: the third is 16k, all in the card.
      slider.onChanged!(2);
      await _settle(tester);
      expect(find.textContaining('Tutto nella scheda: la velocità piena'), findsOneWidget);
      expect(find.text('16k'), findsWidgets);
      await tap(tester, 'lm-start');
      expect((fm.bodies['PUT /api/setup/engine'] as Map)['engine'], {
        'variant': 'cuda',
        'model': 'Qwen3-30B-A3B-Q4_K_M.gguf',
        'ctx': 16384,
      });
      await done(tester);
    });

    testWidgets(
      '3.12.10: our recommended engine, gold, off until on; on, its context and its id go with the start',
      (tester) async {
        fm.files.add({'file': 'Qwen3-30B-A3B-Q4_K_M.gguf', 'bytes': 18500000000, 'partial': false});
        await open(tester);
        await tap(tester, 'lm-card-qwen3-30b');
        expect(find.byKey(const Key('impr-recommended')), findsOneWidget);
        expect(find.text('Impostazioni consigliate'), findsOneWidget);
        expect(
          find.textContaining(
            'Legge a blocchi di 128 token, più corti se il contesto è più lungo. Contesto 64k, tutto nella scheda.',
          ),
          findsOneWidget,
        );
        expect(find.textContaining('NVIDIA RTX 4080 SUPER'), findsOneWidget);
        await tap(tester, 'impr-switch-recommended');
        expect(fm.queries.any((q) => q.contains('recommended=qwen3-30b')), isTrue);
        await tap(tester, 'lm-start');
        expect((fm.bodies['PUT /api/setup/engine'] as Map)['engine'], {
          'variant': 'cuda',
          'model': 'Qwen3-30B-A3B-Q4_K_M.gguf',
          'ctx': 65536,
          'recommended': 'qwen3-30b',
        });
        await done(tester);
      },
    );

    testWidgets('3.12.10: the processor threads, automatic until moved, then with the start', (
      tester,
    ) async {
      fm.files.add({'file': 'Qwen3-30B-A3B-Q4_K_M.gguf', 'bytes': 18500000000, 'partial': false});
      await open(tester);
      await tap(tester, 'lm-card-qwen3-30b');
      expect(find.byKey(const Key('threads-choice')), findsOneWidget);
      expect(find.text('Thread del processore per scrivere'), findsOneWidget);
      expect(find.text('Thread del processore per leggere il messaggio'), findsOneWidget);
      expect(find.text('automatico'), findsNWidgets(2));
      expect(find.textContaining('Questo processore ne ha 16.'), findsOneWidget);
      // Untouched: nothing is sent.
      await tap(tester, 'lm-start');
      expect(
        (fm.bodies['PUT /api/setup/engine'] as Map)['engine'],
        isNot(anyOf(contains('threads'), contains('threadsBatch'))),
      );
      final write = tester.widget<Slider>(find.byKey(const Key('threads-write-slider')));
      write.onChanged!(6);
      await _settle(tester);
      final read = tester.widget<Slider>(find.byKey(const Key('threads-read-slider')));
      read.onChanged!(16);
      await _settle(tester);
      expect(find.text('automatico'), findsNothing);
      await tap(tester, 'lm-start');
      expect((fm.bodies['PUT /api/setup/engine'] as Map)['engine'], {
        'variant': 'cuda',
        'model': 'Qwen3-30B-A3B-Q4_K_M.gguf',
        'threads': 6,
        'threadsBatch': 16,
      });
      await done(tester);
    });

    testWidgets('the same in English', (tester) async {
      await open(tester, lang: 'en');
      await tap(tester, 'lm-card-qwen3-30b');
      expect(find.text('Improvements'), findsOneWidget);
      expect(find.textContaining('Tried by us on this model'), findsNWidgets(2));
      await done(tester);
    });

    testWidgets('the activation carries No Repack; the measure asks first, then shows both ways', (
      tester,
    ) async {
      fm.files.add({'file': 'Qwen3-30B-A3B-Q4_K_M.gguf', 'bytes': 18500000000, 'partial': false});
      await open(tester);
      await tap(tester, 'lm-card-qwen3-30b');
      // A switch that is locked does nothing.
      await tap(tester, 'impr-switch-prefetch');
      // Long context is locked here (no sliding-window layers): nothing is sent for it.
      expect(find.byKey(const Key('impr-lock-longContext')), findsOneWidget);
      expect(
        find.textContaining('Spento: funziona solo con i modelli che hanno strati'),
        findsNWidgets(2),
      );
      await tap(tester, 'impr-switch-longContext');
      await tap(tester, 'impr-switch-noRepack');
      await tap(tester, 'lm-start');
      expect(fm.bodies['PUT /api/setup/engine'], {
        'engine': {'variant': 'cuda', 'model': 'Qwen3-30B-A3B-Q4_K_M.gguf', 'noRepack': true},
      });
      // The measure: asked first (No), then yes.
      await tap(tester, 'impr-measure-noRepack');
      expect(
        find.text(
          'Misurare No Repack su questo computer?'.replaceFirst('No Repack', 'Qwen3 30B A3B'),
        ),
        findsOneWidget,
      );
      await tap(tester, 'dialog-no');
      expect(fm.calls.where((c) => c.contains('improvement-test')), isEmpty);
      await tap(tester, 'impr-measure-noRepack');
      await tap(tester, 'dialog-yes');
      expect(fm.bodies['POST /api/setup/engine/improvement-test'], {
        'engine': {'variant': 'cuda', 'model': 'Qwen3-30B-A3B-Q4_K_M.gguf', 'noRepack': true},
        'improvement': 'noRepack',
      });
      expect(find.byKey(const Key('impr-run')), findsOneWidget);
      expect(find.text('Senza'), findsOneWidget);
      expect(find.text('Con'), findsOneWidget);
      expect(find.text('2,9'), findsOneWidget);
      expect(find.text('3,3'), findsOneWidget);
      await done(tester);
    });

    testWidgets('the MTP choice only where the model has it, its gold line, the activation', (
      tester,
    ) async {
      fm.files.add({'file': 'Qwen3.8-27B-Q4_K_M.gguf', 'bytes': 16500000000, 'partial': false});
      fm.files.add({'file': 'Qwen3-30B-A3B-Q4_K_M.gguf', 'bytes': 18500000000, 'partial': false});
      await open(tester);
      await tap(tester, 'lm-tab-slow');
      await tap(tester, 'lm-card-qwen3.8-27b');
      expect(find.byKey(const Key('impr-spec-mtp')), findsOneWidget);
      expect(
        find.textContaining(
          "Con l'MTP del modello. Scrittura da 2,98 a 3,88 token/s (+30%). Intel i5-12500H.",
        ),
        findsOneWidget,
      );
      await tap(tester, 'impr-spec-mtp');
      expect(find.textContaining('nessun secondo modello'), findsOneWidget);
      await tap(tester, 'lm-start');
      expect(fm.bodies['PUT /api/setup/engine'], {
        'engine': {'variant': 'cuda', 'model': 'Qwen3.8-27B-Q4_K_M.gguf', 'speculative': 'mtp'},
      });
      await done(tester);
    });

    testWidgets(
      'p3.13.0: Long context, gold, switched on: the context call and the start carry it',
      (tester) async {
        fm.files.add({'file': 'Qwen3.8-27B-Q4_K_M.gguf', 'bytes': 16500000000, 'partial': false});
        await open(tester);
        await tap(tester, 'lm-tab-slow');
        await tap(tester, 'lm-card-qwen3.8-27b');
        expect(find.text('Contesto lungo'), findsOneWidget);
        expect(find.byKey(const Key('impr-lock-longContext')), findsNothing);
        expect(find.byKey(const Key('impr-tested-longContext')), findsOneWidget);
        expect(find.textContaining('Scrittura da 4,70 a 44,80 token/s'), findsOneWidget);
        expect(fm.queries.any((q) => q.contains('longContext=1')), isFalse);
        expect(find.textContaining('Oltre 16k una parte del modello'), findsOneWidget);
        await tap(tester, 'impr-switch-longContext');
        expect(fm.queries.any((q) => q.contains('longContext=1')), isTrue);
        expect(find.textContaining('Oltre 16k la parte più vecchia'), findsOneWidget);
        await tap(tester, 'lm-start');
        expect(fm.bodies['PUT /api/setup/engine'], {
          'engine': {'variant': 'cuda', 'model': 'Qwen3.8-27B-Q4_K_M.gguf', 'longContext': true},
        });
        await done(tester);
      },
    );

    testWidgets('p3.14.0: Selective reading is locked until Long context is on, then it is sent', (
      tester,
    ) async {
      fm.files.add({'file': 'Qwen3.8-27B-Q4_K_M.gguf', 'bytes': 16500000000, 'partial': false});
      await open(tester);
      await tap(tester, 'lm-tab-slow');
      await tap(tester, 'lm-card-qwen3.8-27b');
      expect(find.text('Lettura selettiva (sperimentale)'), findsOneWidget);
      expect(find.byKey(const Key('impr-lock-selectiveReading')), findsOneWidget);
      expect(find.text('Spento: serve Contesto lungo acceso.'), findsOneWidget);
      expect(find.byKey(const Key('impr-tested-selectiveReading')), findsOneWidget);
      await tap(tester, 'impr-switch-selectiveReading');
      await tap(tester, 'impr-switch-longContext');
      expect(find.byKey(const Key('impr-lock-selectiveReading')), findsNothing);
      await tap(tester, 'impr-switch-selectiveReading');
      await tap(tester, 'lm-start');
      expect(fm.bodies['PUT /api/setup/engine'], {
        'engine': {
          'variant': 'cuda',
          'model': 'Qwen3.8-27B-Q4_K_M.gguf',
          'longContext': true,
          'selectiveReading': true,
        },
      });
      await done(tester);
    });

    testWidgets('the measure button needs the model on disk', (tester) async {
      await open(tester);
      await tap(tester, 'lm-card-qwen3-30b');
      expect(find.byKey(const Key('impr-measure-noRepack')), findsNothing);
      await done(tester);
    });
  });
}
