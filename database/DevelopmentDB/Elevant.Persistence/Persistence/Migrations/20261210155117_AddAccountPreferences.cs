using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Elevant.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddAccountPreferences : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "account_preferences",
                schema: "iam",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    account_id = table.Column<long>(type: "bigint", nullable: false),
                    preference_key = table.Column<string>(type: "varchar(64)", unicode: false, maxLength: 64, nullable: false),
                    schema_version = table.Column<short>(type: "smallint", nullable: false),
                    document_json = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    public_id = table.Column<Guid>(type: "uniqueidentifier", nullable: false, defaultValueSql: "NEWSEQUENTIALID()"),
                    created_at = table.Column<DateTimeOffset>(type: "datetimeoffset(3)", precision: 3, nullable: false, defaultValueSql: "SYSUTCDATETIME()"),
                    updated_at = table.Column<DateTimeOffset>(type: "datetimeoffset(3)", precision: 3, nullable: false, defaultValueSql: "SYSUTCDATETIME()"),
                    row_version = table.Column<byte[]>(type: "rowversion", rowVersion: true, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_account_preferences", x => x.id);
                    table.CheckConstraint("ck_account_preferences_document", "ISJSON([document_json]) = 1 AND LEN([document_json]) <= 12000");
                    table.CheckConstraint("ck_account_preferences_key", "[preference_key] = 'occ-map-layers'");
                    table.CheckConstraint("ck_account_preferences_schema_version", "[schema_version] >= 1");
                    table.ForeignKey(
                        name: "FK_account_preferences_accounts_account_id",
                        column: x => x.account_id,
                        principalSchema: "iam",
                        principalTable: "accounts",
                        principalColumn: "id");
                });

            migrationBuilder.CreateIndex(
                name: "IX_account_preferences_public_id",
                schema: "iam",
                table: "account_preferences",
                column: "public_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ux_account_preferences_account_key",
                schema: "iam",
                table: "account_preferences",
                columns: new[] { "account_id", "preference_key" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "account_preferences",
                schema: "iam");
        }
    }
}
