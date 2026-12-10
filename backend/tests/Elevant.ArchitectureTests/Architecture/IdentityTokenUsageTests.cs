using System.Text.RegularExpressions;

namespace Elevant.ArchitectureTests.Architecture;

/// <summary>
/// ELEVANT registers Identity without token providers (<c>AddIdentityCore</c> without <c>AddDefaultTokenProviders</c>,
/// in <c>database/DevelopmentDB/Elevant.Persistence/DependencyInjection.cs</c>), so every token API of
/// <c>UserManager</c> throws <c>NotSupportedException</c> at run time. Until 10 December 2026 both internal
/// «Restablecer clave» routes called one and answered 500. Passwords are set through <c>AccountPasswordReset</c>, and
/// the one-time email secrets live in <c>EfAccountEmailStore</c>.
/// </summary>
public sealed partial class IdentityTokenUsageTests
{
    private static readonly string[] SourceRoots = ["backend", "database/DevelopmentDB"];

    [Fact]
    public void NoServerCodeCallsTheTokenApisOfUserManager()
    {
        var root = FindRepositoryRoot();
        var offenders = SourceRoots
            .SelectMany(source => Directory.EnumerateFiles(Path.Combine(root, source.Replace('/', Path.DirectorySeparatorChar)),
                "*.cs", SearchOption.AllDirectories))
            .Where(path => !IsOutsideTheServer(Path.GetRelativePath(root, path)))
            .SelectMany(path => TokenApiCall().Matches(File.ReadAllText(path))
                .Select(match => $"{Path.GetRelativePath(root, path).Replace('\\', '/')}: {match.Value.Trim()}"))
            .ToArray();

        Assert.Empty(offenders);
    }

    /// <summary>Build output and the tests, which name these calls only to forbid them.</summary>
    private static bool IsOutsideTheServer(string relativePath)
    {
        var segments = relativePath.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        return segments.Any(segment => segment is "bin" or "obj" or "tests");
    }

    [GeneratedRegex(@"\.(?:Generate(?:PasswordReset|EmailConfirmation|ChangeEmail|ChangePhoneNumber|TwoFactor|User)TokenAsync|Verify(?:User|TwoFactor)TokenAsync)\s*\(", RegexOptions.CultureInvariant)]
    private static partial Regex TokenApiCall();

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null)
        {
            if (File.Exists(Path.Combine(directory.FullName, "Directory.Build.props")) &&
                File.Exists(Path.Combine(directory.FullName, "backend", "Elevant.sln")))
                return directory.FullName;
            directory = directory.Parent;
        }
        throw new InvalidOperationException("The repository root was not found above the test output.");
    }
}
