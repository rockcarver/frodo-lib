// matrix: decide by role, uses &{esv.zion.hostname}
var role = nodeState.get("role");
if (role === "neo") {
	outcome = "true";
} else {
	outcome = "false";
}
