import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:trishal_survey/i18n.dart';
import 'package:trishal_survey/main.dart';
import 'package:trishal_survey/update_service.dart';

void main() {
  test('Semantic version comparison detects newer releases accurately', () {
    expect(UpdateService.isNewerVersion('1.4.0', '1.3.0'), isTrue);
    expect(UpdateService.isNewerVersion('2.0.0', '1.9.9'), isTrue);
    expect(UpdateService.isNewerVersion('1.4.0', '1.4.0'), isFalse);
    expect(UpdateService.isNewerVersion('1.3.0', '1.4.0'), isFalse);
  });

  testWidgets('App starts on Email+Password Auth screen with Sign In, Create Account, and Forgot Password', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    final lang = LangController();
    await tester.pumpWidget(TrishalSurveyApp(lang: lang));
    await tester.pumpAndSettle();

    expect(find.text('লগইন'), findsOneWidget);
    expect(find.text('অ্যাকাউন্ট তৈরি'), findsOneWidget);
    expect(find.text('পাসওয়ার্ড ভুলে গেছেন?'), findsOneWidget);

    await tester.tap(find.text('EN'));
    await tester.pumpAndSettle();
    expect(find.text('Sign In'), findsOneWidget);
    expect(find.text('Create Account'), findsOneWidget);
    expect(find.text('Forgot password?'), findsOneWidget);
  });
}
