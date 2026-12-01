import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:uniraite/screens/recuperar_password_screen.dart';
import 'package:uniraite/state/auth_state.dart';

Widget _app({String correo = ''}) => ChangeNotifierProvider(
      create: (_) => AuthState(),
      child: MaterialApp(home: RecuperarPasswordScreen(correoInicial: correo)),
    );

void main() {
  testWidgets('pide el correo antes de enviar el código', (tester) async {
    await tester.pumpWidget(_app());
    expect(find.text('Enviar código'), findsOneWidget);
    expect(find.text('Código de 6 dígitos'), findsNothing);

    await tester.tap(find.text('Enviar código'));
    await tester.pump();
    expect(find.text('Escribe tu correo.'), findsOneWidget);
  });

  testWidgets('prellena el correo que se escribió en el login', (tester) async {
    await tester.pumpWidget(_app(correo: 'ana@alumnos.utleon.edu.mx'));
    expect(find.text('ana@alumnos.utleon.edu.mx'), findsOneWidget);
  });
}
