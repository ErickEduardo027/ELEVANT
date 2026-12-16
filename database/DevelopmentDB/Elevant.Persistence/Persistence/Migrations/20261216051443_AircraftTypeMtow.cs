using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Elevant.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AircraftTypeMtow : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "mtow_kg",
                schema: "ref",
                table: "aircraft_types",
                type: "int",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_aircraft_type_mtow",
                schema: "ref",
                table: "aircraft_types",
                sql: "[mtow_kg] IS NULL OR [mtow_kg] BETWEEN 1000 AND 700000");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_aircraft_type_mtow",
                schema: "ref",
                table: "aircraft_types");

            migrationBuilder.DropColumn(
                name: "mtow_kg",
                schema: "ref",
                table: "aircraft_types");
        }
    }
}
