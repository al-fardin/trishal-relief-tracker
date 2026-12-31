import 'package:flutter_test/flutter_test.dart';
import 'package:trishal_survey/i18n.dart';
import 'package:trishal_survey/main.dart';

void main() {
  testWidgets('Trishal Survey app renders header and BN/EN toggle', (WidgetTester tester) async {
    final lang = LangController();
    await tester.pumpWidget(TrishalSurveyApp(lang: lang));
    expect(find.text('ত্রিশাল সহায়তা জরিপ'), findsOneWidget);
    expect(find.text('বাংলা'), findsOneWidget);
    expect(find.text('EN'), findsOneWidget);

    await tester.tap(find.text('EN'));
    await tester.pumpAndSettle();
    expect(find.text('TRISHAL SURVEY'), findsOneWidget);
  });
}
