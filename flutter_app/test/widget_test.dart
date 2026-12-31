import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:trishal_survey/i18n.dart';
import 'package:trishal_survey/main.dart';

void main() {
  testWidgets('App starts on Auth screen with Login, Register, and BN/EN toggle', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    final lang = LangController();
    await tester.pumpWidget(TrishalSurveyApp(lang: lang));
    await tester.pumpAndSettle();

    expect(find.text('ত্রিশাল সহায়তা জরিপ'), findsOneWidget);
    expect(find.text('লগইন'), findsOneWidget);
    expect(find.text('অ্যাকাউন্ট তৈরি'), findsOneWidget);

    await tester.tap(find.text('EN'));
    await tester.pumpAndSettle();
    expect(find.text('TRISHAL SURVEY'), findsOneWidget);
    expect(find.text('Create Account'), findsOneWidget);
  });
}
