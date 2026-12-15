import { useState } from "react";
import { Image, Text, TouchableOpacity, View } from "react-native";
import { Image as CoverImage } from "expo-image";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { getAvatarSource } from "@/utils/defaultAvatar";
import { resolveMediaUrl } from "@/utils/mediaUrl";
import type { Post } from "./types";

type Props = {
  post: Post;
  compact: boolean;
  likes: string;
  onLike: (id: number) => void;
};

export function DiscoveryCard({ post, compact, likes, onLike }: Props) {
  const router = useSafeRouter();
  const recipe = post.linked_recipe;
  const cover = post.image_url || post.image_urls?.[0] || recipe?.image_url;
  const [aspectRatio, setAspectRatio] = useState(1);
  const [failedCover, setFailedCover] = useState<string>();
  const photo = cover && failedCover !== cover ? cover : null;
  const content = post.content.trim();
  // The publisher saves the optional title on the first line of the post.
  const firstBreak = content.indexOf("\n");
  const title = firstBreak < 0 ? content : content.slice(0, firstBreak).trimEnd();
  const body = firstBreak < 0 ? "" : content.slice(firstBreak + 1).trim();

  const author = (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={`查看${post.username}的主页`}
      onPress={event => {
        event.stopPropagation();
        router.push("/user-profile", { userId: post.user_id });
      }}
      className="min-h-11 min-w-0 flex-1 flex-row items-center gap-1.5">
      <Image source={getAvatarSource(post.avatar_url, post.user_id ?? post.username)}
        className="h-[22px] w-[22px] shrink-0 rounded-full" />
      <Text className="flex-1 text-xs font-medium text-copy-muted" numberOfLines={1}>{post.username}</Text>
    </TouchableOpacity>
  );
  const heart = (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={post.is_liked ? "取消点赞" : "点赞"}
      accessibilityState={{ selected: !!post.is_liked }} accessibilityValue={{ text: String(post.likes_count) }}
      onPress={event => {
        event.stopPropagation();
        onLike(post.id);
      }}
      className="min-h-11 min-w-11 flex-row items-center justify-end gap-1">
      <FontAwesome6 name="heart" size={15} colorClassName={post.is_liked ? "accent-critical" : "accent-copy-muted"} solid={post.is_liked} />
      <Text className={post.is_liked ? "text-xs text-critical" : "text-xs text-copy-muted"}>{likes}</Text>
    </TouchableOpacity>
  );

  return (
    <View className="mb-2 overflow-hidden rounded-xl bg-surface">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={content || recipe?.title || "查看动态"}
        onPress={() => router.push("/post-detail", { id: post.id, postData: post })} activeOpacity={0.85}>
        {photo && (
          <View className="bg-surface-secondary">
            <CoverImage
              source={{ uri: resolveMediaUrl(photo) }}
              contentFit="cover"
              style={{ width: "100%", aspectRatio }}
              onLoad={({ source }) => {
                if (source.width > 0 && source.height > 0) {
                  setAspectRatio(Math.max(0.65, Math.min(2, source.width / source.height)));
                }
              }}
              onError={() => setFailedCover(photo)}
            />
            {(post.image_urls?.length ?? 0) > 1 && (
              <View className="absolute right-2 top-2 flex-row items-center gap-1 rounded-full bg-black/50 px-2 py-1">
                <FontAwesome6 name="images" size={11} color="#fff" />
                <Text className="text-xs font-bold text-white">{post.image_urls?.length}</Text>
              </View>
            )}
          </View>
        )}
        {!!title && (photo ? (
          <Text numberOfLines={2} className={compact
            ? "px-2 pt-2 text-base font-bold leading-[22px] text-ink"
            : "px-2.5 pt-2 text-[17px] font-bold leading-[23px] text-ink"}>
            {title}
          </Text>
        ) : (
          <View className="gap-2 px-3.5 pb-2 pt-4">
            <Text numberOfLines={5} className="text-xl font-bold leading-7 text-ink">{title}</Text>
            {!!body && <Text numberOfLines={3} className="text-sm leading-5 text-copy-muted">{body}</Text>}
          </View>
        ))}
        {!photo && !title && (
          <Text className="px-3 pt-4 text-sm text-copy-muted">
            {recipe ? "分享了一道菜谱" : "图片暂时无法显示"}
          </Text>
        )}
        {!!post.recommendation_reason && (
          <Text numberOfLines={1} className="px-2.5 pt-1 text-xs text-brand">{post.recommendation_reason}</Text>
        )}
      </TouchableOpacity>
      {recipe && (
        <TouchableOpacity accessibilityRole="link" accessibilityLabel={`查看关联菜谱 ${recipe.title}`}
          onPress={event => {
            event.stopPropagation();
            router.push("/recipe-detail", { id: recipe.id });
          }}
          className="mx-2.5 mt-1 min-h-11 flex-row items-center gap-1.5 py-1">
          <FontAwesome6 name="book-open" size={13} colorClassName="accent-brand" />
          <View className="min-w-0 flex-1">
            <Text className="text-xs font-bold text-brand" numberOfLines={2}>{recipe.title}</Text>
            {recipe.cook_time > 0 && <Text className="text-xs text-copy-muted">{recipe.cook_time} 分钟</Text>}
          </View>
          <FontAwesome6 name="chevron-right" size={10} colorClassName="accent-brand" />
        </TouchableOpacity>
      )}
      <View className="flex-row items-center gap-1 px-2.5">{author}{heart}</View>
    </View>
  );
}
