import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../models/models.dart';
import '../state/auth_state.dart';
import '../widgets/comunes.dart';

/// Perfil de otro usuario (chofer o pasajero): calificación y reseñas recibidas.
class PerfilPublicoScreen extends StatelessWidget {
  const PerfilPublicoScreen({super.key, required this.idUsuario, this.nombre});

  final int idUsuario;

  /// Nombre ya conocido, para mostrarlo en la barra mientras carga.
  final String? nombre;

  static Future<void> abrir(BuildContext context, int idUsuario, {String? nombre}) => Navigator.push(
    context,
    MaterialPageRoute(
      builder: (_) => PerfilPublicoScreen(idUsuario: idUsuario, nombre: nombre),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final api = context.read<AuthState>().api;
    return Scaffold(
      appBar: AppBar(title: Text(nombre ?? 'Perfil')),
      body: Cargador<PerfilPublico>(
        cargar: () => api.perfilPublico(idUsuario),
        builder: (context, p, _) => _Contenido(p),
      ),
    );
  }
}

class _Contenido extends StatelessWidget {
  const _Contenido(this.p);
  final PerfilPublico p;

  @override
  Widget build(BuildContext context) {
    final tema = Theme.of(context);
    final esquema = tema.colorScheme;
    final desde = DateFormat.yMMMM('es_MX').format(p.fechaRegistro);

    return ListView(
      padding: const EdgeInsets.only(bottom: 32),
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(p.nombre, style: tema.textTheme.headlineMedium),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                      decoration: BoxDecoration(
                        color: esquema.surfaceContainerHigh,
                        borderRadius: BorderRadius.circular(20),
                      ),
                      child: Calificacion(p.calificacion, totalResenas: p.totalResenas),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'En UniRaite desde $desde',
                      style: tema.textTheme.bodyMedium?.copyWith(color: esquema.onSurfaceVariant),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              Avatar(p.nombre, radio: 40, fotoUrl: p.fotoUrl),
            ],
          ),
        ),
        Seccion(p.totalResenas == 1 ? '1 reseña' : '${p.totalResenas} reseñas'),
        if (p.resenas.isEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            child: Text(
              'Todavía nadie ha calificado a esta persona.',
              style: tema.textTheme.bodyLarge?.copyWith(color: esquema.onSurfaceVariant),
            ),
          ),
        for (final r in p.resenas)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      for (var i = 0; i < 5; i++)
                        Icon(
                          Icons.star_rounded,
                          size: 18,
                          color: i < r.calificacion ? esquema.onSurface : esquema.outlineVariant,
                        ),
                      const Spacer(),
                      Text(
                        DateFormat.yMMMd('es_MX').format(r.fecha),
                        style: tema.textTheme.bodySmall?.copyWith(color: esquema.onSurfaceVariant),
                      ),
                    ],
                  ),
                  if (r.comentario != null && r.comentario!.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(r.comentario!, style: tema.textTheme.bodyLarge),
                  ],
                  const SizedBox(height: 6),
                  Text('— ${r.autor}', style: tema.textTheme.bodyMedium?.copyWith(color: esquema.onSurfaceVariant)),
                ],
              ),
            ),
          ),
      ],
    );
  }
}
