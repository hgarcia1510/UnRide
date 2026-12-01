-- UniRaite - Migración 005: recuperación de contraseña
-- Para bases existentes. Se puede ejecutar varias veces (IF NOT EXISTS):
--   mysql -u root -p uniraite < migracion_005_recuperar_password.sql
CREATE TABLE IF NOT EXISTS Recuperaciones_Password (
    id_usuario   INT PRIMARY KEY,
    codigo_hash  CHAR(64) NOT NULL,
    expira       DATETIME NOT NULL,
    enviado_en   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    intentos     TINYINT UNSIGNED NOT NULL DEFAULT 0,
    CONSTRAINT fk_recuperaciones_usuario FOREIGN KEY (id_usuario)
        REFERENCES Usuarios(id_usuario) ON DELETE CASCADE
) ENGINE=InnoDB;
