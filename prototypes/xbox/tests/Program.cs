using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using MineCord.Xbox;

internal static class Program
{
    private const string Message = "Xbox transport checked 🎮";

    private static void Expect(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
        Console.WriteLine("PASS " + message);
    }

    private static async Task Fails<T>(Func<Task> test, string message) where T : Exception
    {
        try { await test(); }
        catch (T) { Expect(true, message); return; }
        throw new Exception(message);
    }

    public static async Task Main(string[] args)
    {
        if (args.Length != 3 || !Uri.TryCreate(args[0], UriKind.Absolute, out var origin) || !origin.IsLoopback)
            throw new Exception("Use an isolated loopback fixture.");
        await Fails<ArgumentException>(() => Task.FromResult(new MineCordConsoleClient(new Uri("http://example.invalid"))),
            "refused public plaintext");
        using var console = new MineCordConsoleClient(origin);
        await Fails<InvalidOperationException>(() => console.DirectoryAsync(), "signed out cannot fetch friends");
        await Fails<InvalidOperationException>(() => console.SignInAsync("ConsoleA", "invalid"), "invalid sign-in refused");
        Expect((await console.SignInAsync("ConsoleA", "Xbox-smoke-only-123!")).Equals("ConsoleA", StringComparison.OrdinalIgnoreCase),
            "signed in through the actual MineCord HTTP endpoint");
        await Fails<InvalidOperationException>(() => console.SignInAsync("ConsoleB", "Xbox-smoke-only-123!"),
            "refused account switch without logout");
        var directory = await console.DirectoryAsync();
        Expect(directory.GetProperty("friends").EnumerateArray().Any(friend =>
            string.Equals(friend.GetString(), "ConsoleB", StringComparison.OrdinalIgnoreCase)),
            "loaded accepted friend from signed-in socket");
        Expect(directory.GetProperty("servers").EnumerateArray().Any(server => server.GetProperty("id").GetString() == args[1]),
            "loaded actual server list");
        var rows = ConsoleRoom.FromDirectory(directory);
        var groupRow = rows.Single(row => row.Group == args[2]);
        Expect(groupRow.Label == "Group: Xbox group" && groupRow.Peer == null && groupRow.Channel == null,
            "rendered existing group in the Xbox conversation list");
        Expect(!groupRow.SameConversation(rows.Single(row => row.Peer == "ConsoleB")) &&
            groupRow.SameConversation(ConsoleRoom.FromDirectory(directory).Single(row => row.Group == args[2])),
            "group selection remains distinct from a direct message and survives refresh");
        await Fails<ArgumentException>(() => console.SendAsync("ConsoleB", " "), "blank send refused locally");
        await Fails<MineCordConsoleClient.SendRejectedException>(() => console.SendAsync("not-a-member", Message),
            "server rejection not counted as delivery");
        Expect(await console.SendAsync("ConsoleB", Message), "received correlated direct-message delivery acknowledgement");
        Expect(await console.SendChannelAsync(args[1], "general", Message + " channel"),
            "received correlated channel delivery acknowledgement");
        using var peer = new MineCordConsoleClient(origin);
        await peer.SignInAsync("ConsoleB", "Xbox-smoke-only-123!");
        Expect((await peer.HistoryAsync("ConsoleA")).EnumerateArray().Any(row => row.GetProperty("text").GetString() == Message),
            "second account received actual direct message");
        Expect((await peer.ChannelHistoryAsync(args[1], "general")).EnumerateArray().Any(row =>
            row.GetProperty("text").GetString() == Message + " channel"),
            "second account read saved channel message");
        Expect(await console.SendGroupAsync(args[2], Message + " group"),
            "received correlated group delivery acknowledgement");
        Expect((await peer.GroupHistoryAsync(args[2])).EnumerateArray().Any(row =>
            row.GetProperty("text").GetString() == Message + " group"), "another group member read the saved message");
        using var outsider = new MineCordConsoleClient(origin);
        await outsider.SignInAsync("ConsoleOutsider", "Xbox-smoke-only-123!");
        var outsiderDirectory = ConsoleRoom.FromDirectory(await outsider.DirectoryAsync());
        Expect(!outsiderDirectory.Any(row => row.Group == args[2]), "non-member directory omitted the private group");
        await Fails<InvalidOperationException>(() => outsider.GroupHistoryAsync(args[2]), "non-member could not load group history");
        await Fails<MineCordConsoleClient.SendRejectedException>(() => outsider.SendGroupAsync(args[2], Message),
            "non-member could not send to the private group");
        Expect(await outsider.SignOutAsync(), "non-member fixture signed out");
        await Fails<InvalidOperationException>(() => peer.ChannelHistoryAsync("secret", "general"),
            "server refused inaccessible channel history");
        Expect(await console.SignOutAsync() && await peer.SignOutAsync(), "signed out through the actual MineCord HTTP endpoint");
        await Fails<InvalidOperationException>(() => console.HistoryAsync("ConsoleB"), "no private messages after logout");
    }
}
