import { Redirect } from "expo-router";

import { useServers } from "../server";

export default function Index() {
  return <Redirect href={useServers().origin ? "/topics" : "/servers"} />;
}
