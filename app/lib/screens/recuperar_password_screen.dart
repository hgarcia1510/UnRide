import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../state/auth_state.dart';
import '../widgets/comunes.dart';

/// Restablecer contraseña en dos pasos: (1) pedir código al correo, (2) código + nueva contraseña.
/// Regresa `true` si la contraseña se cambió.
class RecuperarPasswordScreen extends StatefulWidget {
  const RecuperarPasswordScreen({super.key, this.correoInicial = ''});

  final String correoInicial;

  @override
  State<RecuperarPasswordScreen> createState() => _RecuperarPasswordScreenState();
}

class _RecuperarPasswordScreenState extends State<RecuperarPasswordScreen> {
  final _form = GlobalKey<FormState>();
  late final _correo = TextEditingController(text: widget.correoInicial);
  final _codigo = TextEditingController();
  final _password = TextEditingController();
  final _confirmar = TextEditingController();
  bool _codigoEnviado = false;
  bool _enviando = false;
  bool _ocultar = true;

  @override
  void dispose() {
    _correo.dispose();
    _codigo.dispose();
    _password.dispose();
    _confirmar.dispose();
    super.dispose();
  }

  Future<void> _ejecutar(Future<void> Function() accion) async {
    setState(() => _enviando = true);
    try {
      await accion();
    } catch (e) {
      if (mounted) mostrarMensaje(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _enviando = false);
    }
  }

  Future<void> _pedirCodigo() async {
    final correo = _correo.text.trim();
    if (!correo.contains('@')) {
      mostrarMensaje(context, 'Escribe tu correo.', error: true);
      return;
    }
    await _ejecutar(() async {
      await context.read<AuthState>().api.recuperarPassword(correo);
      if (!mounted) return;
      setState(() => _codigoEnviado = true);
      mostrarMensaje(context, 'Si el correo está registrado, te enviamos un código. Revisa también el correo no deseado.');
    });
  }

  Future<void> _restablecer() async {
    if (!_form.currentState!.validate()) return;
    await _ejecutar(() async {
      await context.read<AuthState>().api.restablecerPassword(_correo.text.trim(), _codigo.text.trim(), _password.text);
      if (!mounted) return;
      mostrarMensaje(context, 'Contraseña actualizada. Ya puedes iniciar sesión.');
      Navigator.pop(context, true);
    });
  }

  @override
  Widget build(BuildContext context) {
    final tema = Theme.of(context);
    final cargando = const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5));

    return Scaffold(
      appBar: AppBar(title: const Text('Recuperar contraseña')),
      body: Form(
        key: _form,
        child: ListView(padding: const EdgeInsets.all(20), children: [
          Container(
            padding: const EdgeInsets.all(18),
            decoration: BoxDecoration(
              color: tema.colorScheme.surfaceContainerLow,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Icon(Icons.lock_reset_rounded, size: 26),
              const SizedBox(width: 14),
              Expanded(
                child: Text(
                  _codigoEnviado
                      ? 'Escribe el código de 6 dígitos que llegó a tu correo y elige una contraseña nueva.'
                      : 'Te enviaremos un código a tu correo para que puedas elegir una contraseña nueva.',
                  style: tema.textTheme.bodyLarge,
                ),
              ),
            ]),
          ),
          const SizedBox(height: 24),
          TextFormField(
            controller: _correo,
            enabled: !_codigoEnviado,
            keyboardType: TextInputType.emailAddress,
            autofillHints: const [AutofillHints.email],
            decoration: const InputDecoration(
              labelText: 'Correo',
              prefixIcon: Icon(Icons.mail_outline_rounded),
            ),
          ),
          if (!_codigoEnviado) ...[
            const SizedBox(height: 20),
            FilledButton(
              onPressed: _enviando ? null : _pedirCodigo,
              child: _enviando ? cargando : const Text('Enviar código'),
            ),
          ] else ...[
            const SizedBox(height: 12),
            TextFormField(
              controller: _codigo,
              autofocus: true,
              keyboardType: TextInputType.number,
              autofillHints: const [AutofillHints.oneTimeCode],
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
              decoration: const InputDecoration(
                labelText: 'Código de 6 dígitos',
                prefixIcon: Icon(Icons.pin_outlined),
              ),
              validator: (v) => (v ?? '').length == 6 ? null : 'Escribe los 6 dígitos',
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _password,
              obscureText: _ocultar,
              autofillHints: const [AutofillHints.newPassword],
              decoration: InputDecoration(
                labelText: 'Contraseña nueva',
                prefixIcon: const Icon(Icons.lock_outline_rounded),
                suffixIcon: IconButton(
                  icon: Icon(_ocultar ? Icons.visibility_outlined : Icons.visibility_off_outlined),
                  onPressed: () => setState(() => _ocultar = !_ocultar),
                ),
              ),
              validator: (v) => (v ?? '').length >= 8 ? null : 'Mínimo 8 caracteres',
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _confirmar,
              obscureText: _ocultar,
              onFieldSubmitted: (_) => _restablecer(),
              decoration: const InputDecoration(
                labelText: 'Confirma la contraseña',
                prefixIcon: Icon(Icons.lock_outline_rounded),
              ),
              validator: (v) => v == _password.text ? null : 'Las contraseñas no coinciden',
            ),
            const SizedBox(height: 20),
            FilledButton(
              onPressed: _enviando ? null : _restablecer,
              child: _enviando ? cargando : const Text('Cambiar contraseña'),
            ),
            const SizedBox(height: 8),
            TextButton(
              onPressed: _enviando ? null : _pedirCodigo,
              child: const Text('Reenviar código'),
            ),
            TextButton(
              onPressed: _enviando ? null : () => setState(() => _codigoEnviado = false),
              child: const Text('Usar otro correo'),
            ),
          ],
        ]),
      ),
    );
  }
}
