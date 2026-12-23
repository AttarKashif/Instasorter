import React from 'react';

export const PostCardSkeleton: React.FC = () => {
  return (
    <div className="ios-card rounded-[16px] overflow-hidden animate-pulse">
      <div className="px-3 py-2.5 flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-full ios-fill shrink-0" />
        <div className="h-3 w-24 ios-fill rounded" />
      </div>
      <div className="aspect-[4/5] w-full ios-fill" />
      <div className="p-3.5 space-y-2">
        <div className="h-3 w-4/5 ios-fill rounded" />
        <div className="h-3 w-2/3 ios-fill rounded" />
      </div>
    </div>
  );
};

export const PostRowSkeleton: React.FC = () => {
  return (
    <div className="ios-card rounded-[16px] overflow-hidden max-w-[540px] mx-auto animate-pulse">
      <div className="px-3.5 py-2.5 flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-full ios-fill shrink-0" />
        <div className="h-3 w-28 ios-fill rounded" />
      </div>
      <div className="aspect-[4/5] w-full ios-fill" />
      <div className="p-3.5 space-y-2">
        <div className="h-3 w-4/5 ios-fill rounded" />
        <div className="h-3 w-2/3 ios-fill rounded" />
      </div>
    </div>
  );
};
